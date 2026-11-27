/**
 * HSK Sentinel Trader — agent loop.
 *
 * Paper mode (default): reads the live testnet pool price, runs the active
 * strategy, and simulates fills with the V3 quote math (v3math.ts) against
 * real pool state. No funds move.
 *
 * Live mode (--live): NOT available in this build. It needs (1) testnet HSK
 * in the agent wallet (faucet, see README) and (2) the testnet SwapRouter02
 * address, which HSKSwap has not published. The agent refuses to start in
 * live mode until both exist — it never guesses a router address.
 *
 * State is written to state.json (repo root) every tick; the dashboard
 * server reads it, and the dashboard's controls (controls.json) are picked
 * up on the next tick.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PoolReader } from "./chain/pool.js";
import { fetchLiveHskUsd } from "./chain/priceFeed.js";
import { loadSettings } from "./config.js";
import { quoteExactInput } from "./chain/v3math.js";
import {
  DEFAULT_MOMENTUM_PARAMS,
  momentumDecide,
  type MomentumPosition,
} from "./strategies/momentum.js";

export interface AgentState {
  mode: "paper" | "live";
  strategy: "momentum" | "marketmaking";
  priceUsdtPerHsk: number;
  priceSource: "pool" | "coingecko";
  cashUsdt: number;
  hsk: number;
  equityUsdt: number;
  position: MomentumPosition | null;
  trades: { time: string; side: string; price: number; sizeUsdt: number; reason: string }[];
  controls: {
    riskPerTrade: number;
    maxPositionSize: number;
    pollSeconds: number;
    paused: boolean;
  };
  updatedAt: string;
  note: string;
}

const STATE_PATH = new URL("../../state.json", import.meta.url).pathname;
const CONTROLS_PATH = new URL("../../controls.json", import.meta.url).pathname;

function loadControls(settings: ReturnType<typeof loadSettings>) {
  const base = {
    riskPerTrade: settings.riskPerTrade,
    maxPositionSize: settings.maxPositionSize,
    pollSeconds: settings.pollSeconds,
    paused: false,
  };
  if (!existsSync(CONTROLS_PATH)) return base;
  try {
    return { ...base, ...JSON.parse(readFileSync(CONTROLS_PATH, "utf-8")) };
  } catch {
    return base;
  }
}

async function main(): Promise<void> {
  const settings = loadSettings();
  const live = process.argv.includes("--live");
  if (live) {
    console.error(
      "Live mode is not available in this build: the agent wallet has no " +
        "testnet HSK (faucet is reCAPTCHA-gated) and HSKSwap has not published " +
        "the testnet SwapRouter02 address. Run in paper mode (default).",
    );
    process.exit(2);
  }
  const strategyFlag = process.argv.find((a) => a.startsWith("--strategy="));
  const strategy = (strategyFlag?.split("=")[1] ??
    settings.strategy) as AgentState["strategy"];

  console.log(`HSK Sentinel Trader — paper mode, strategy=${strategy}`);
  console.log("Pool: HSKSwap testnet USDT/WHSK 0.05% (chain 133). Ctrl+C to stop.");

  const reader = new PoolReader();
  // Warmup: the live agent collects its own ticks from the TESTNET POOL
  // price (USDT per WHSK, ~78). It must NOT warm up from the CoinGecko
  // series — that is the real HSK market (~$0.08), a different price scale
  // from the testnet mock WHSK. The agent stays in "warmup" (no trades)
  // until it has 28+ live ticks (~28 min at 60s polls).
  const closes: number[] = [];
  let cash = settings.paperCapitalUsdt;
  let position: MomentumPosition | null = null;
  const trades: AgentState["trades"] = [];

  const saveState = (price: number, source: "pool" | "coingecko") => {
    const state: AgentState = {
      mode: "paper",
      strategy,
      priceUsdtPerHsk: price,
      priceSource: source,
      cashUsdt: cash,
      hsk: position ? position.amountHsk : 0,
      equityUsdt: cash + (position ? position.amountHsk * price : 0),
      position,
      trades: trades.slice(-50),
      controls: loadControls(settings),
      updatedAt: new Date().toISOString(),
      note: "Paper mode: fills simulated from live testnet pool quotes. No funds move.",
    };
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  };

  for (;;) {
    const controls = loadControls(settings);
    let price = 0;
    let source: "pool" | "coingecko" = "pool";
    try {
      const pool = await reader.read();
      price = pool.priceUsdtPerWhsk;
    } catch (err) {
      console.warn(`pool read failed (${(err as Error).message}), falling back to CoinGecko`);
      try {
        price = await fetchLiveHskUsd();
        source = "coingecko";
      } catch {
        console.warn("CoinGecko fallback failed too; waiting for next tick");
        await new Promise((r) => setTimeout(r, controls.pollSeconds * 1000));
        continue;
      }
    }
    closes.push(price);
    if (closes.length > 500) closes.shift();

    if (!controls.paused && strategy === "momentum") {
      const equity = cash + (position ? position.amountHsk * price : 0);
      const params = {
        ...DEFAULT_MOMENTUM_PARAMS,
        riskPerTrade: controls.riskPerTrade,
        maxPositionSize: controls.maxPositionSize,
      };
      const action = momentumDecide(closes, closes.length - 1, position, equity, params);
      if (action.type === "buy" && !position) {
        // paper fill: quote USDT -> WHSK against live pool state
        const pool = await reader.read().catch(() => null);
        let amountHsk: number;
        if (pool) {
          const q = quoteExactInput({
            sqrtPriceX96: pool.sqrtPriceX96,
            liquidity: pool.liquidity,
            fee: pool.fee,
            amountIn: BigInt(Math.round(action.sizeUsdt * 1e18)),
            zeroForOne: true,
          });
          amountHsk = Number(q.amountOut) / 1e18;
        } else {
          amountHsk = (action.sizeUsdt * (1 - params.feePerSide)) / price;
        }
        cash -= action.sizeUsdt;
        position = {
          entryPrice: price,
          sizeUsdt: action.sizeUsdt,
          amountHsk,
          stopPrice: action.stopPrice,
          peakPrice: price,
          entryIndex: closes.length - 1,
        };
        trades.push({ time: new Date().toISOString(), side: "BUY", price, sizeUsdt: action.sizeUsdt, reason: action.reason });
        console.log(`BUY  $${action.sizeUsdt.toFixed(2)} @ ${price.toFixed(4)} (${action.reason})`);
      } else if (action.type === "sell" && position) {
        const pool = await reader.read().catch(() => null);
        let proceeds: number;
        if (pool) {
          const q = quoteExactInput({
            sqrtPriceX96: pool.sqrtPriceX96,
            liquidity: pool.liquidity,
            fee: pool.fee,
            amountIn: BigInt(Math.round(position.amountHsk * 1e18)),
            zeroForOne: false,
          });
          proceeds = Number(q.amountOut) / 1e18;
        } else {
          proceeds = position.amountHsk * price * (1 - params.feePerSide);
        }
        const pnl = proceeds - position.sizeUsdt;
        cash += proceeds;
        trades.push({ time: new Date().toISOString(), side: "SELL", price, sizeUsdt: proceeds, reason: `${action.reason} | PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}` });
        console.log(`SELL $${proceeds.toFixed(2)} @ ${price.toFixed(4)} (${action.reason}) PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}`);
        position = null;
      } else if (position && price > position.peakPrice) {
        position.peakPrice = price;
      }
    } else if (!controls.paused && strategy === "marketmaking") {
      // Paper MM in the live loop is intentionally minimal: the full MM
      // simulation lives in the backtest (it needs an hourly series, not a
      // 60s tick). Here we just track the pool price and report readiness.
      console.log(`MM paper tick: price ${price.toFixed(4)} USDT/HSK (full MM runs in backtest)`);
    }

    saveState(price, source);
    const equity = cash + (position ? position.amountHsk * price : 0);
    console.log(
      `[${new Date().toISOString()}] price ${price.toFixed(4)} | equity $${equity.toFixed(2)} | ` +
        `cash $${cash.toFixed(2)} | HSK ${position ? position.amountHsk.toFixed(2) : "0.00"} | ${source}`,
    );
    await new Promise((r) => setTimeout(r, controls.pollSeconds * 1000));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
