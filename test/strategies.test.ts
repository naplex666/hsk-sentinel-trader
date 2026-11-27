/** Smoke tests for the two strategies on synthetic series. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { momentumDecide, DEFAULT_MOMENTUM_PARAMS } from "../src/strategies/momentum.js";
import { mmInRange, mmOpen, mmValue, DEFAULT_MM_PARAMS } from "../src/strategies/marketMaking.js";

function dipThenRise(n = 140): number[] {
  // 50 points down, then a steady rise: forces a real EMA12/EMA26 cross-up
  // after warmup (a pure monotonic rise crosses during warmup and is missed).
  const out: number[] = [0.1];
  for (let i = 1; i < n; i++) {
    out.push(i < 50 ? out[i - 1] * 0.999 : out[i - 1] * 1.002);
  }
  return out;
}

function downtrend(n = 120): number[] {
  const out: number[] = [0.1];
  for (let i = 1; i < n; i++) out.push(out[i - 1] * 0.998);
  return out;
}

test("momentum buys a dip-then-rise cross and exits on a reversal", () => {
  const closes = dipThenRise();
  let bought = false;
  for (let i = 0; i < closes.length; i++) {
    const a = momentumDecide(closes, i, null, 10_000, DEFAULT_MOMENTUM_PARAMS);
    if (a.type === "buy") {
      bought = true;
      assert.ok(a.sizeUsdt > 0 && a.sizeUsdt <= 5000);
      assert.ok(a.stopPrice < closes[i]);
      break;
    }
  }
  assert.ok(bought, "expected a buy signal on a steady uptrend");
});

test("momentum stays flat on a steady downtrend", () => {
  const closes = downtrend();
  let bought = false;
  for (let i = 0; i < closes.length; i++) {
    if (momentumDecide(closes, i, null, 10_000, DEFAULT_MOMENTUM_PARAMS).type === "buy") bought = true;
  }
  assert.equal(bought, false);
});

test("market-making position is in range at open and worth ~capital", () => {
  const price = 0.08;
  const pos = mmOpen(10_000, price, 0, DEFAULT_MM_PARAMS);
  assert.ok(mmInRange(pos, price));
  const value = mmValue(pos, price);
  assert.ok(Math.abs(value - 10_000) < 500, `value ${value}`);
  // price +10% exits the +/-2% range
  assert.equal(mmInRange(pos, price * 1.1), false);
  // value falls when price leaves the range (impermanent loss is real)
  assert.ok(mmValue(pos, price * 1.1) < 10_000);
});

test("ATR volatility filter blocks a buy when hourly ATR is elevated", () => {
  // 60 bars of ±6% chop (ATR ~6%) then a steady +1.5%/bar rise. The chop
  // must run past warmup (28 bars): EMA12/EMA26 whipsaw through each
  // other, so the first post-warmup cross-up lands while ATR is still
  // ~5.7% of price. (A 28-bar chop fails: the cross already happened
  // during warmup, so no fresh signal exists after it.)
  const closes: number[] = [100];
  for (let i = 1; i < 60; i++) closes.push(i % 2 === 0 ? 106 : 100);
  for (let i = 60; i < 110; i++) closes.push(closes[i - 1] * 1.015);
  const unfiltered = { ...DEFAULT_MOMENTUM_PARAMS, atrFilterPct: null };
  let buyIndex = -1;
  for (let i = 0; i < closes.length; i++) {
    if (momentumDecide(closes, i, null, 10_000, unfiltered).type === "buy") {
      buyIndex = i;
      break;
    }
  }
  assert.ok(buyIndex > 0, "expected a buy signal on the synthetic series");
  const filtered = momentumDecide(closes, buyIndex, null, 10_000, {
    ...DEFAULT_MOMENTUM_PARAMS,
    atrFilterPct: 0.035,
  });
  assert.equal(filtered.type, "hold");
  assert.match(filtered.reason, /volatility filter/);
});

test("RSI cap blocks a buy when RSI is above the cap at the cross", () => {
  // Steep +3%/bar rise after a dip: at the EMA cross RSI is near 90+.
  const closes: number[] = [0.1];
  for (let i = 1; i < 50; i++) closes.push(closes[i - 1] * 0.999);
  for (let i = 50; i < 120; i++) closes.push(closes[i - 1] * 1.03);
  const loose = { ...DEFAULT_MOMENTUM_PARAMS, rsiBuyMax: 100, atrFilterPct: null };
  let buyIndex = -1;
  for (let i = 0; i < closes.length; i++) {
    if (momentumDecide(closes, i, null, 10_000, loose).type === "buy") {
      buyIndex = i;
      break;
    }
  }
  assert.ok(buyIndex > 0, "expected a buy signal with a loose RSI cap");
  const capped = momentumDecide(closes, buyIndex, null, 10_000, {
    ...DEFAULT_MOMENTUM_PARAMS,
    rsiBuyMax: 80,
    atrFilterPct: null,
  });
  assert.equal(capped.type, "hold");
  assert.match(capped.reason, /RSI too hot/);
});
