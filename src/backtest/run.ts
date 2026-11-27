/**
 * Backtest runner: both strategies, same series, same capital.
 * Usage: npm run backtest [-- --days 90 --capital 10000 --out results.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { loadSeries, sliceSeries } from "../chain/priceFeed.js";
import { DEFAULT_MOMENTUM_PARAMS } from "../strategies/momentum.js";
import { backtestMarketMaking, backtestMomentum, type BacktestResult } from "./engine.js";

function arg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

function printResult(r: BacktestResult): void {
  console.log(`\n=== ${r.strategy.toUpperCase()} ===`);
  console.log(`points            : ${r.points}`);
  console.log(`start capital     : $${r.startCapitalUsdt.toFixed(2)}`);
  console.log(`end equity        : $${r.endEquityUsdt.toFixed(2)}`);
  console.log(`PnL               : ${r.pnlUsdt >= 0 ? "+" : ""}$${r.pnlUsdt.toFixed(2)} (${r.pnlPct.toFixed(2)}%)`);
  console.log(`trades / cycles   : ${r.trades} (W ${r.wins} / L ${r.losses}, win rate ${r.winRatePct.toFixed(1)}%)`);
  console.log(`max drawdown      : ${r.maxDrawdownPct.toFixed(2)}%`);
  console.log(`sharpe (hourly→ann): ${r.sharpeHourly.toFixed(2)}`);
  console.log(`fees paid         : $${r.feesPaidUsdt.toFixed(2)}`);
}

const days = Number(arg("days", "90"));
const capital = Number(arg("capital", "10000"));
const outPath = arg("out", "");
// Strategy overrides: --rsi <max> (RSI buy cap) --atr <pct|null> (volatility
// filter, e.g. 0.04 = 4%; "null" disables). --grid runs the full grid.
const rsiOverride = arg("rsi", "");
const atrOverride = arg("atr", "");
const momentumParams = {
  ...DEFAULT_MOMENTUM_PARAMS,
  ...(rsiOverride ? { rsiBuyMax: Number(rsiOverride) } : {}),
  ...(atrOverride
    ? { atrFilterPct: atrOverride === "null" ? null : Number(atrOverride) }
    : {}),
};

const full = loadSeries(new URL("../../../data/hsk-90d-hourly.json", import.meta.url).pathname);
const series = sliceSeries(full, days);
const from = new Date(series[0].t).toISOString().slice(0, 10);
const to = new Date(series[series.length - 1].t).toISOString().slice(0, 10);
console.log(`HSK/USDT hourly closes ${from} → ${to} (${series.length} points), capital $${capital}`);

if (process.argv.includes("--grid")) {
  // Grid: ATR% {none, 3.5, 4.0, 4.5} x rsiBuyMax {70, 75, 80} on the same
  // series. Keep a combo only if PnL improves AND max DD does not worsen,
  // or DD improves with PnL not worsening (rule stated in the task).
  const baseline = backtestMomentum(series, capital, DEFAULT_MOMENTUM_PARAMS);
  console.log(
    `\nBASELINE (ATR filter off, RSI max 80): PnL ${baseline.pnlPct.toFixed(2)}%, ` +
      `DD ${baseline.maxDrawdownPct.toFixed(2)}%, ${baseline.trades} trades, ` +
      `win ${baseline.winRatePct.toFixed(1)}%`,
  );
  const atrs: (number | null)[] = [null, 0.035, 0.04, 0.045];
  const rsis = [70, 75, 80];
  const rows: {
    atrFilterPct: number | null;
    rsiBuyMax: number;
    pnlPct: number;
    maxDrawdownPct: number;
    trades: number;
    winRatePct: number;
    feesPaidUsdt: number;
    keeps: boolean;
  }[] = [];
  for (const a of atrs) {
    for (const r of rsis) {
      if (a === null && r === 80) continue; // = baseline
      const res = backtestMomentum(series, capital, {
        ...DEFAULT_MOMENTUM_PARAMS,
        atrFilterPct: a,
        rsiBuyMax: r,
      });
      const pnlBetter = res.pnlPct > baseline.pnlPct;
      const ddBetter = res.maxDrawdownPct < baseline.maxDrawdownPct;
      const keeps =
        (pnlBetter && res.maxDrawdownPct <= baseline.maxDrawdownPct) ||
        (ddBetter && res.pnlPct >= baseline.pnlPct);
      rows.push({
        atrFilterPct: a,
        rsiBuyMax: r,
        pnlPct: res.pnlPct,
        maxDrawdownPct: res.maxDrawdownPct,
        trades: res.trades,
        winRatePct: res.winRatePct,
        feesPaidUsdt: res.feesPaidUsdt,
        keeps,
      });
      console.log(
        `ATR ${a === null ? "off " : (a * 100).toFixed(1) + "%"} | RSI max ${r} | ` +
          `PnL ${res.pnlPct.toFixed(2)}% | DD ${res.maxDrawdownPct.toFixed(2)}% | ` +
          `${res.trades} trades | win ${res.winRatePct.toFixed(1)}% | ` +
          `fees $${res.feesPaidUsdt.toFixed(2)} | ${keeps ? "KEEP" : "drop"}`,
      );
    }
  }
  const kept = rows.filter((r) => r.keeps);
  console.log("\n=== GRID VERDICT ===");
  if (kept.length === 0) {
    console.log("No combo passes the keep rule — defaults unchanged (ATR filter off, RSI max 80).");
  } else {
    kept.sort((x, y) => y.pnlPct - x.pnlPct || x.maxDrawdownPct - y.maxDrawdownPct);
    const best = kept[0];
    console.log(
      `Best kept combo: ATR ${best.atrFilterPct === null ? "off" : (best.atrFilterPct * 100).toFixed(1) + "%"}, ` +
        `RSI max ${best.rsiBuyMax} — PnL ${best.pnlPct.toFixed(2)}% (baseline ${baseline.pnlPct.toFixed(2)}%), ` +
        `DD ${best.maxDrawdownPct.toFixed(2)}% (baseline ${baseline.maxDrawdownPct.toFixed(2)}%).`,
    );
    console.log("Apply it to DEFAULT_MOMENTUM_PARAMS in src/strategies/momentum.ts, then re-run the plain backtest.");
  }
  if (outPath) {
    writeFileSync(outPath, JSON.stringify({ baseline, rows }, null, 2));
    console.log(`\nGrid results written to ${outPath}`);
  }
  process.exit(0);
}

const momentum = backtestMomentum(series, capital, momentumParams);
const mm = backtestMarketMaking(series, capital);
printResult(momentum);
printResult(mm);

const winner =
  momentum.pnlPct > mm.pnlPct
    ? momentum.pnlPct === mm.pnlPct
      ? null
      : momentum
    : mm;
const loser = winner === momentum ? mm : momentum;
console.log("\n=== VERDICT ===");
if (winner) {
  console.log(
    `Winner: ${winner.strategy} (${winner.pnlPct.toFixed(2)}% vs ${loser.pnlPct.toFixed(2)}%), ` +
      `max DD ${winner.maxDrawdownPct.toFixed(2)}% vs ${loser.maxDrawdownPct.toFixed(2)}%`,
  );
} else {
  console.log("Tie on PnL.");
}

if (outPath) {
  writeFileSync(outPath, JSON.stringify({ series: { from, to, points: series.length }, momentum, mm }, null, 2));
  console.log(`\nFull results written to ${outPath}`);
}

// keep the raw series import used (avoids unused warnings in some setups)
void readFileSync;
