/**
 * Backtest runner: both strategies, same series, same capital.
 * Usage: npm run backtest [-- --days 90 --capital 10000 --out results.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { loadSeries, sliceSeries } from "../chain/priceFeed.js";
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

const full = loadSeries(new URL("../../../data/hsk-90d-hourly.json", import.meta.url).pathname);
const series = sliceSeries(full, days);
const from = new Date(series[0].t).toISOString().slice(0, 10);
const to = new Date(series[series.length - 1].t).toISOString().slice(0, 10);
console.log(`HSK/USDT hourly closes ${from} → ${to} (${series.length} points), capital $${capital}`);

const momentum = backtestMomentum(series, capital);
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
