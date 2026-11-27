/**
 * HSK Sentinel Trader — agent loop.
 *
 * Paper mode (default): reads the live testnet pool price, runs the active
 * strategy, and simulates fills with the V3 quote math (v3math.ts) against
 * real pool state. No funds move.
 *
 * Live mode (--live): executes REAL swaps on HSK testnet via the verified
 * HSKSwap SwapRouter02 (0xa6914E66690c6794244B5f66a09eAEbf66254237 — code
 * ~24.4 KB, factory()/WETH9() verified). Requires AGENT_PRIVATE_KEY and a
 * funded wallet; refuses to start while the wallet holds 0 tHSK (faucet
 * not claimed yet). amountOutMinimum comes from the agent's own V3 quote
 * minus 1% slippage. No CoinGecko fallback in live mode: a wrong price
 * scale must never drive a real swap.
 *
 * Live-local mode (--live-local): the same execution path against the
 * Hardhat mocks (MockRouter) on a local chain — the loop proven by
 * scripts/live-local.ts. Needs LOCAL_RPC_URL, LOCAL_PRIVATE_KEY,
 * LOCAL_ROUTER_ADDRESS, LOCAL_POOL_ADDRESS, LOCAL_USDT, LOCAL_WHSK.
 * amountOutMinimum is 0 (local mock only).
 *
 * State is written to state.json (repo root) every tick; the dashboard
 * server reads it, and the dashboard's controls (controls.json) are picked
 * up on the next tick.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Contract, JsonRpcProvider, Wallet, formatUnits, parseUnits } from "ethers";
import { PoolReader } from "./chain/pool.js";
import { fetchLiveHskUsd } from "./chain/priceFeed.js";
import { loadSettings, TESTNET, TESTNET_CONTRACTS } from "./config.js";
import { quoteExactInput } from "./chain/v3math.js";
import { executeExactInputSingle, tokenBalance } from "./chain/liveSwap.js";
import {
  DEFAULT_MOMENTUM_PARAMS,
  momentumDecide,
  type MomentumPosition,
} from "./strategies/momentum.js";

export interface AgentState {
  mode: "paper" | "live" | "live-local";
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

const MOCK_POOL_ABI = ["function price() view returns (uint256)"] as const;

type Mode = AgentState["mode"];

interface RunContext {
  mode: Mode;
  wallet: Wallet | null;
  routerAddress: string | null;
  usdt: string | null;
  whsk: string | null;
  fee: number;
  /** slippage tolerance in basis points (100 = 1%); 0 = no minimum (local only) */
  slippageBps: number;
  localPoolAddress: string | null;
  provider: JsonRpcProvider | null;
}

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

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.length > 0 ? v : undefined;
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

async function setupLive(): Promise<RunContext> {
  const key = env("AGENT_PRIVATE_KEY");
  if (!key) {
    fail(
      "Live mode needs AGENT_PRIVATE_KEY (testnet wallet key, see .env.example). " +
        "Run in paper mode (default) until the wallet is set up.",
    );
  }
  const provider = new JsonRpcProvider(TESTNET.rpcUrl);
  const wallet = new Wallet(key, provider);
  const native = await provider.getBalance(wallet.address);
  if (native === 0n) {
    fail(
      `Live mode refused: agent wallet ${wallet.address} holds 0 tHSK. ` +
        "Claim testnet HSK once in a browser at https://faucet.hsk.xyz, then retry.",
    );
  }
  console.log(`Live mode: wallet ${wallet.address}, native balance ${formatUnits(native, 18)} tHSK`);
  return {
    mode: "live",
    wallet,
    routerAddress: TESTNET_CONTRACTS.swapRouter02,
    usdt: TESTNET_CONTRACTS.usdt,
    whsk: TESTNET_CONTRACTS.whsk,
    fee: TESTNET_CONTRACTS.poolFee,
    slippageBps: 100, // 1%
    localPoolAddress: null,
    provider,
  };
}

async function setupLiveLocal(): Promise<RunContext> {
  const missing = ["LOCAL_RPC_URL", "LOCAL_PRIVATE_KEY", "LOCAL_ROUTER_ADDRESS", "LOCAL_POOL_ADDRESS", "LOCAL_USDT", "LOCAL_WHSK"].filter(
    (k) => !env(k),
  );
  if (missing.length > 0) {
    fail(`Live-local mode needs env vars: ${missing.join(", ")}. See README "Live execution proof".`);
  }
  const provider = new JsonRpcProvider(env("LOCAL_RPC_URL")!);
  const wallet = new Wallet(env("LOCAL_PRIVATE_KEY")!, provider);
  return {
    mode: "live-local",
    wallet,
    routerAddress: env("LOCAL_ROUTER_ADDRESS")!,
    usdt: env("LOCAL_USDT")!,
    whsk: env("LOCAL_WHSK")!,
    fee: Number(env("LOCAL_POOL_FEE") ?? 500),
    slippageBps: 0, // local mock only: no minimum
    localPoolAddress: env("LOCAL_POOL_ADDRESS")!,
    provider,
  };
}

async function readPrice(
  ctx: RunContext,
  reader: PoolReader,
): Promise<{ price: number; source: "pool" | "coingecko" }> {
  if (ctx.mode === "live-local") {
    const pool = new Contract(ctx.localPoolAddress!, MOCK_POOL_ABI, ctx.provider!);
    const raw = (await pool.price()) as bigint;
    return { price: Number(formatUnits(raw, 18)), source: "pool" };
  }
  const pool = await reader.read();
  return { price: pool.priceUsdtPerWhsk, source: "pool" };
}

interface FillResult {
  amountHsk: number;
  /** raw token units received (live modes only; paper fills are simulated) */
  rawAmountOut: bigint | null;
  txHash: string | null;
}

async function fillBuy(
  ctx: RunContext,
  reader: PoolReader,
  sizeUsdt: number,
  price: number,
): Promise<FillResult | null> {
  if (ctx.mode === "paper") {
    const pool = await reader.read().catch(() => null);
    let amountHsk: number;
    if (pool) {
      const q = quoteExactInput({
        sqrtPriceX96: pool.sqrtPriceX96,
        liquidity: pool.liquidity,
        fee: pool.fee,
        amountIn: BigInt(Math.round(sizeUsdt * 1e18)),
        zeroForOne: true,
      });
      amountHsk = Number(q.amountOut) / 1e18;
    } else {
      amountHsk = (sizeUsdt * (1 - DEFAULT_MOMENTUM_PARAMS.feePerSide)) / price;
    }
    return { amountHsk, rawAmountOut: null, txHash: null };
  }
  // live / live-local: real swap through the router
  const wallet = ctx.wallet!;
  const amountIn = parseUnits(sizeUsdt.toFixed(6), 18);
  const balance = await tokenBalance(ctx.usdt!, wallet.address, wallet);
  if (balance < amountIn) {
    console.warn(
      `BUY skipped: USDT balance ${formatUnits(balance, 18)} < size ${sizeUsdt.toFixed(2)}`,
    );
    return null;
  }
  let minOut = 0n;
  if (ctx.mode === "live") {
    const pool = await reader.read();
    const q = quoteExactInput({
      sqrtPriceX96: pool.sqrtPriceX96,
      liquidity: pool.liquidity,
      fee: pool.fee,
      amountIn,
      zeroForOne: true,
    });
    minOut = (q.amountOut * BigInt(10000 - ctx.slippageBps)) / 10000n;
  }
  const res = await executeExactInputSingle(wallet, {
    routerAddress: ctx.routerAddress!,
    tokenIn: ctx.usdt!,
    tokenOut: ctx.whsk!,
    fee: ctx.fee,
    amountIn,
    amountOutMinimum: minOut,
  });
  return { amountHsk: Number(formatUnits(res.amountOut, 18)), rawAmountOut: res.amountOut, txHash: res.txHash };
}

async function fillSell(
  ctx: RunContext,
  reader: PoolReader,
  position: MomentumPosition,
  rawHsk: bigint | null,
  price: number,
): Promise<{ proceeds: number; txHash: string | null }> {
  if (ctx.mode === "paper") {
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
      proceeds = position.amountHsk * price * (1 - DEFAULT_MOMENTUM_PARAMS.feePerSide);
    }
    return { proceeds, txHash: null };
  }
  const wallet = ctx.wallet!;
  const amountIn = rawHsk ?? parseUnits(position.amountHsk.toFixed(6), 18);
  let minOut = 0n;
  if (ctx.mode === "live") {
    const pool = await reader.read();
    const q = quoteExactInput({
      sqrtPriceX96: pool.sqrtPriceX96,
      liquidity: pool.liquidity,
      fee: pool.fee,
      amountIn,
      zeroForOne: false,
    });
    minOut = (q.amountOut * BigInt(10000 - ctx.slippageBps)) / 10000n;
  }
  const res = await executeExactInputSingle(wallet, {
    routerAddress: ctx.routerAddress!,
    tokenIn: ctx.whsk!,
    tokenOut: ctx.usdt!,
    fee: ctx.fee,
    amountIn,
    amountOutMinimum: minOut,
  });
  return { proceeds: Number(formatUnits(res.amountOut, 18)), txHash: res.txHash };
}

async function main(): Promise<void> {
  const settings = loadSettings();
  const live = process.argv.includes("--live");
  const liveLocal = process.argv.includes("--live-local");
  let ctx: RunContext;
  if (live && liveLocal) fail("Pass --live or --live-local, not both.");
  if (live) ctx = await setupLive();
  else if (liveLocal) ctx = await setupLiveLocal();
  else {
    ctx = {
      mode: "paper",
      wallet: null,
      routerAddress: null,
      usdt: null,
      whsk: null,
      fee: 0,
      slippageBps: 0,
      localPoolAddress: null,
      provider: null,
    };
  }
  const strategyFlag = process.argv.find((a) => a.startsWith("--strategy="));
  const strategy = (strategyFlag?.split("=")[1] ??
    settings.strategy) as AgentState["strategy"];

  console.log(`HSK Sentinel Trader — ${ctx.mode} mode, strategy=${strategy}`);
  if (ctx.mode === "paper") {
    console.log("Pool: HSKSwap testnet USDT/WHSK 0.05% (chain 133). Ctrl+C to stop.");
  } else if (ctx.mode === "live") {
    console.log(`Router: HSKSwap testnet SwapRouter02 ${ctx.routerAddress}. Real testnet swaps. Ctrl+C to stop.`);
  } else {
    console.log(`Router: local MockRouter ${ctx.routerAddress}. Ctrl+C to stop.`);
  }

  const reader = new PoolReader();
  // Warmup: the live agent collects its own ticks from the TESTNET POOL
  // price (USDT per WHSK, ~78). It must NOT warm up from the CoinGecko
  // series — that is the real HSK market (~$0.08), a different price scale
  // from the testnet mock WHSK. The agent stays in "warmup" (no trades)
  // until it has 28+ live ticks (~28 min at 60s polls).
  const closes: number[] = [];
  let cash = settings.paperCapitalUsdt;
  let position: MomentumPosition | null = null;
  let rawHsk: bigint | null = null; // exact WHSK received (live modes only)
  const trades: AgentState["trades"] = [];

  const saveState = (price: number, source: "pool" | "coingecko") => {
    const note =
      ctx.mode === "paper"
        ? "Paper mode: fills simulated from live testnet pool quotes. No funds move."
        : ctx.mode === "live"
          ? "Live mode: real testnet swaps via HSKSwap SwapRouter02."
          : "Live-local mode: real swaps against the local MockRouter.";
    const state: AgentState = {
      mode: ctx.mode,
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
      note,
    };
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
  };

  for (;;) {
    const controls = loadControls(settings);
    let price = 0;
    let source: "pool" | "coingecko" = "pool";
    try {
      ({ price, source } = await readPrice(ctx, reader));
    } catch (err) {
      if (ctx.mode === "paper") {
        console.warn(`pool read failed (${(err as Error).message}), falling back to CoinGecko`);
        try {
          price = await fetchLiveHskUsd();
          source = "coingecko";
        } catch {
          console.warn("CoinGecko fallback failed too; waiting for next tick");
          await new Promise((r) => setTimeout(r, controls.pollSeconds * 1000));
          continue;
        }
      } else {
        // Live modes never trade on a fallback price: skip the tick.
        console.warn(`price read failed (${(err as Error).message}); skipping tick`);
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
        const fill = await fillBuy(ctx, reader, action.sizeUsdt, price);
        if (!fill) {
          // fill skipped (e.g. insufficient balance); stay flat, retry next tick
        } else {
          cash -= action.sizeUsdt;
          rawHsk = fill.rawAmountOut;
          position = {
            entryPrice: price,
            sizeUsdt: action.sizeUsdt,
            amountHsk: fill.amountHsk,
            stopPrice: action.stopPrice,
            peakPrice: price,
            entryIndex: closes.length - 1,
          };
          trades.push({
            time: new Date().toISOString(),
            side: "BUY",
            price,
            sizeUsdt: action.sizeUsdt,
            reason: `${action.reason}${fill.txHash ? ` | tx ${fill.txHash}` : ""}`,
          });
          console.log(
            `BUY  $${action.sizeUsdt.toFixed(2)} @ ${price.toFixed(4)} (${action.reason})${fill.txHash ? ` tx ${fill.txHash}` : ""}`,
          );
        }
      } else if (action.type === "sell" && position) {
        const fill = await fillSell(ctx, reader, position, rawHsk, price);
        const pnl = fill.proceeds - position.sizeUsdt;
        cash += fill.proceeds;
        trades.push({
          time: new Date().toISOString(),
          side: "SELL",
          price,
          sizeUsdt: fill.proceeds,
          reason: `${action.reason} | PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}${fill.txHash ? ` | tx ${fill.txHash}` : ""}`,
        });
        console.log(
          `SELL $${fill.proceeds.toFixed(2)} @ ${price.toFixed(4)} (${action.reason}) PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}${fill.txHash ? ` tx ${fill.txHash}` : ""}`,
        );
        position = null;
        rawHsk = null;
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
