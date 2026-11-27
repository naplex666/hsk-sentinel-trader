/**
 * Strategy B — Market-making with concentrated liquidity (HSKSwap V3 style).
 *
 * Mechanics (simulated against the same hourly price series as Strategy A):
 *  - Hold a V3-style position in a range of +/- `rangePct` around the
 *    current price, tick-aligned to the pool's spacing (10 ticks @ 0.05%).
 *  - Capital is split 50/50 HSK/USDT at the range center when the position
 *    opens; its value follows the V3 concentrated-position curve
 *    (see v3math.positionAmounts): inside the range it holds both tokens,
 *    outside it is 100% one side (impermanent loss is real and counted).
 *  - Fee income: the position earns `feeTier * modeledPoolVolume * share`,
 *    where share = positionValue / poolTvlUsd and modeledPoolVolume is a
 *    stated assumption (see below). Fees accrue hourly while in range.
 *  - Rebalance: every `rebalanceHours`, or immediately when the price exits
 *    the range — close the position (realize value), reopen centered at the
 *    new price. Each rebalance pays the pool fee on the swap leg.
 *
 * Stated assumptions (documented, same for every run):
 *  - Pool TVL: $1,000,000 (a healthy HSKSwap mainnet pool; testnet TVL is $0
 *    because the test pool has no priced tokens — see README).
 *  - Modeled daily pool volume: 10% of TVL (typical for an active V3 pool).
 *  - Fee tier: 0.05% (the USDT/WHSK pool's tier).
 * These assumptions are deliberately conservative and identical across runs,
 * so Strategy A vs B is compared on the same footing.
 */
import {
  liquidityForAmounts,
  positionAmounts,
  priceToTick,
  roundTickToSpacing,
  tickToPrice,
} from "../chain/v3math.js";

export interface MarketMakingParams {
  /** half-width of the range, e.g. 0.02 = +/-2% */
  rangePct: number;
  /** pool tick spacing (10 for the 0.05% tier) */
  tickSpacing: number;
  /** hours between scheduled rebalances */
  rebalanceHours: number;
  /** assumed pool TVL in USD (for the fee model) */
  poolTvlUsd: number;
  /** assumed daily pool volume as a fraction of TVL */
  dailyVolumeTvlRatio: number;
  /** pool fee tier as a fraction (0.0005 = 0.05%) */
  feeTier: number;
  /** fee paid on each rebalance swap leg, as a fraction */
  rebalanceFee: number;
}

export const DEFAULT_MM_PARAMS: MarketMakingParams = {
  rangePct: 0.02,
  tickSpacing: 10,
  rebalanceHours: 24,
  poolTvlUsd: 1_000_000,
  dailyVolumeTvlRatio: 0.1,
  feeTier: 0.0005,
  rebalanceFee: 0.0005,
};

export interface MmPosition {
  tickLower: number;
  tickUpper: number;
  /** liquidity L in "token units" (float model, not on-chain uint128) */
  liquidity: number;
  /** total capital allocated to this cycle (position + idle cash leftover) */
  openValueUsd: number;
  /** value actually deployed in the pool at open (<= openValueUsd; the
   *  rest stays cash because liquidityForAmounts takes the min side) */
  deployedValueUsd: number;
  openedAtIndex: number;
  /** fees earned so far in this position, USD */
  feesEarnedUsd: number;
}

/** Open a centered position with `capitalUsd` at `price` (USDT per HSK). */
export function mmOpen(
  capitalUsd: number,
  price: number,
  index: number,
  params: MarketMakingParams = DEFAULT_MM_PARAMS,
): MmPosition {
  const tickCurrent = priceToTick(1 / price); // price here is USDT/HSK; pool price is WHSK/USDT
  const halfWidthTicks = Math.round(
    Math.log(1 + params.rangePct) / Math.log(1.0001),
  );
  const tickLower = roundTickToSpacing(tickCurrent - halfWidthTicks, params.tickSpacing);
  const tickUpper = roundTickToSpacing(tickCurrent + halfWidthTicks, params.tickSpacing);
  // Split capital 50/50 at the center price.
  const amount1 = capitalUsd / 2 / price; // HSK
  const amount0 = capitalUsd / 2; // USDT
  const liquidity = liquidityForAmounts(amount0, amount1, tickLower, tickUpper, tickCurrent);
  const position: MmPosition = {
    tickLower,
    tickUpper,
    liquidity,
    openValueUsd: capitalUsd,
    deployedValueUsd: 0, // filled below
    openedAtIndex: index,
    feesEarnedUsd: 0,
  };
  position.deployedValueUsd = mmValue(position, price);
  return position;
}

/** Mark a position to market at `price` (USDT per HSK). Returns value in USD. */
export function mmValue(position: MmPosition, price: number): number {
  const tickCurrent = priceToTick(1 / price);
  const { amount0, amount1 } = positionAmounts(
    position.liquidity,
    position.tickLower,
    position.tickUpper,
    tickCurrent,
  );
  return amount0 + amount1 * price;
}

/** Is the price inside the position's range? */
export function mmInRange(position: MmPosition, price: number): boolean {
  const tickCurrent = priceToTick(1 / price);
  return tickCurrent >= position.tickLower && tickCurrent < position.tickUpper;
}

/** Hourly fee accrual for a position of `valueUsd` (USD). */
export function mmHourlyFees(
  valueUsd: number,
  params: MarketMakingParams = DEFAULT_MM_PARAMS,
): number {
  const dailyVolume = params.poolTvlUsd * params.dailyVolumeTvlRatio;
  const hourlyVolume = dailyVolume / 24;
  const share = valueUsd / params.poolTvlUsd;
  return share * hourlyVolume * params.feeTier;
}

/** Range bounds (prices) of a position, for display. */
export function mmRangePrices(position: MmPosition): { low: number; high: number } {
  return {
    low: 1 / tickToPrice(position.tickUpper), // USDT per HSK at upper tick
    high: 1 / tickToPrice(position.tickLower),
  };
}
