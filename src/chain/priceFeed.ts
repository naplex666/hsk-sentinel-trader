/**
 * Price series for backtesting + the live price fallback.
 *
 * Canonical backtest series: HSK/USDT hourly closes from CoinGecko
 * (coin `hashkey-ecopoints`), 90 days, 2,161 points, 2026-08-29 → 2026-11-27,
 * range $0.0765 – $0.1091. Saved at data/hsk-90d-hourly.json so backtests are
 * reproducible offline. Refresh with `npm run fetch-prices`.
 */
import { readFileSync, writeFileSync } from "node:fs";

export interface PricePoint {
  /** unix ms */
  t: number;
  /** HSK price in USDT */
  close: number;
}

export function loadSeries(path: string): PricePoint[] {
  const raw = JSON.parse(readFileSync(path, "utf-8")) as {
    prices: [number, number][];
  };
  const points = raw.prices
    .map(([t, close]) => ({ t, close }))
    .filter((p) => Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.t - b.t);
  if (points.length < 100) throw new Error(`price series too short: ${points.length}`);
  return points;
}

export function sliceSeries(points: PricePoint[], days: number): PricePoint[] {
  const hours = Math.floor(days * 24);
  return points.slice(-hours);
}

export async function fetchCoinGeckoHsk(
  days = 90,
  outPath?: string,
): Promise<PricePoint[]> {
  const url =
    `https://api.coingecko.com/api/v3/coins/hashkey-ecopoints/market_chart` +
    `?vs_currency=usd&days=${days}&interval=hourly`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`CoinGecko ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { prices: [number, number][] };
  if (outPath) writeFileSync(outPath, JSON.stringify(json, null, 2));
  return json.prices
    .map(([t, close]) => ({ t, close }))
    .filter((p) => Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.t - b.t);
}

/** Live HSK/USDT spot from CoinGecko (fallback when the pool is stale). */
export async function fetchLiveHskUsd(): Promise<number> {
  const res = await fetch(
    "https://api.coingecko.com/api/v3/simple/price?ids=hashkey-ecopoints&vs_currencies=usd",
    { headers: { accept: "application/json" } },
  );
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const json = (await res.json()) as { "hashkey-ecopoints": { usd: number } };
  return json["hashkey-ecopoints"].usd;
}
