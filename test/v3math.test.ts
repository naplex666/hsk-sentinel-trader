/**
 * Unit tests for the V3 math — verified against LIVE testnet pool state
 * captured 2026-11-27 (USDT/WHSK 0.05% pool):
 *   sqrtPriceX96 = 8963553674165108905173587344
 *   liquidity    = 4357594644943231824550
 *   fee          = 500, tick = -43586, spot = 78.1265 WHSK per USDT
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  liquidityForAmounts,
  positionAmounts,
  priceToTick,
  quoteExactInput,
  sqrtPriceX96ToPrice,
  tickToPrice,
} from "../src/chain/v3math.js";

const SQRT = 8963553674165108905173587344n;
const LIQ = 4357594644943231824550n;

test("spot price matches the live pool (0.0128 WHSK per USDT = 78.1265 USDT/WHSK)", () => {
  const price = sqrtPriceX96ToPrice(SQRT, 18, 18);
  assert.ok(Math.abs(price - 0.012798) < 0.00005, `got ${price}`);
});

test("tick matches the live pool (-43586)", () => {
  assert.equal(priceToTick(1 / 78.12656331427966), -43586);
  assert.ok(Math.abs(tickToPrice(-43586) - 0.012798) < 0.00001);
});

test("quote 1 USDT -> ~0.01279 WHSK (spot minus 0.05% fee, tiny impact)", () => {
  const q = quoteExactInput({
    sqrtPriceX96: SQRT,
    liquidity: LIQ,
    fee: 500,
    amountIn: 1_000_000_000_000_000_000n, // 1 USDT
    zeroForOne: true,
  });
  const out = Number(q.amountOut) / 1e18;
  assert.ok(out > 0.0125 && out < 0.0128, `got ${out}`);
  assert.ok(q.priceImpact < 0.001, `impact ${q.priceImpact}`);
});

test("quote 100 USDT -> ~1.27 WHSK, price impact ~0.26%", () => {
  const q = quoteExactInput({
    sqrtPriceX96: SQRT,
    liquidity: LIQ,
    fee: 500,
    amountIn: 100n * 10n ** 18n,
    zeroForOne: true,
  });
  const out = Number(q.amountOut) / 1e18;
  assert.ok(out > 1.2 && out < 1.28, `got ${out}`);
  assert.ok(q.priceImpact > 0.001 && q.priceImpact < 0.01, `impact ${q.priceImpact}`);
});

test("quote 1 WHSK -> ~78 USDT (reverse direction)", () => {
  const q = quoteExactInput({
    sqrtPriceX96: SQRT,
    liquidity: LIQ,
    fee: 500,
    amountIn: 1n * 10n ** 18n, // 1 WHSK
    zeroForOne: false,
  });
  const out = Number(q.amountOut) / 1e18;
  assert.ok(out > 77 && out < 78.13, `got ${out}`);
});

test("position amounts: centered range holds both tokens", () => {
  const tick = -43586;
  const lower = tick - 200;
  const upper = tick + 200;
  const L = liquidityForAmounts(500, 500 / 78.1265, lower, upper, tick);
  assert.ok(L > 0 && Number.isFinite(L));
  const { amount0, amount1 } = positionAmounts(L, lower, upper, tick);
  assert.ok(amount0 > 0 && amount1 > 0);
  // value at spot ≈ the funded capital (amount1 is WHSK, worth 78.1265 USDT each)
  const value = amount0 + amount1 * 78.1265;
  assert.ok(Math.abs(value - 1000) < 60, `value ${value}`);
});

test("position amounts: price above range -> all token1", () => {
  const { amount0, amount1 } = positionAmounts(1000, -44000, -43200, -43000);
  assert.equal(amount0, 0);
  assert.ok(amount1 > 0);
});
