/**
 * Uniswap V3 math for HSKSwap (a V3 fork), implemented from the whitepaper
 * invariant — no SDK dependency, so the agent can quote from raw pool state.
 *
 * Conventions (token0 = USDT, token1 = WHSK in our pool):
 *   sqrtPriceX96 = sqrt(token1/token0) * 2^96   (Q96 fixed point)
 *   price        = token1 per token0            = (sqrtPriceX96 / 2^96)^2
 *   tick         = log1.0001(price)
 *
 * Swap-within-one-tick (the pool's liquidity L is constant inside a tick):
 *   virtual reserves:  x = L / sqrtP        (token0 side)
 *                       y = L * sqrtP        (token1 side)
 *   zeroForOne (token0 in, token1 out), input dX after fee:
 *       sqrtP' = (L * sqrtP) / (L + dX * sqrtP)      [real numbers]
 *       dY     = L * (sqrtP - sqrtP')
 *   oneForZero (token1 in, token0 out), input dY after fee:
 *       sqrtP' = sqrtP + dY / L
 *       dX     = L * (1/sqrtP' - 1/sqrtP)
 *
 * In Q96 bigint form (Q96 = 2^96):
 *   zeroForOne: sqrtP' = (L * sqrtP * Q96) / (L * Q96 + dX * sqrtP)
 *               dY      = L * (sqrtP - sqrtP') / Q96
 *   oneForZero: sqrtP' = sqrtP + (dY * Q96) / L
 *               dX      = L * Q96 * (sqrtP - sqrtP') / (sqrtP * sqrtP')
 *                         (note: sqrtP' > sqrtP here, so dX is negative in
 *                          the formula above; we take the absolute value)
 *
 * Assumption (documented): the quote assumes the swap does not cross a tick
 * boundary. For our trade sizes vs pool liquidity (L = 4.357e21) the price
 * moves ~0.26% per 100 USDT — a couple of ticks at the 0.05% tier — so the
 * quote is accurate to a few basis points. The backtest uses the same quote
 * for both strategies, so the comparison stays fair.
 */

export const Q96 = 2n ** 96n;
export const FEE_DENOM = 1_000_000n;

/** sqrtPriceX96 -> price of token1 per unit of token0 (plain number). */
export function sqrtPriceX96ToPrice(
  sqrtPriceX96: bigint,
  decimals0 = 18,
  decimals1 = 18,
): number {
  const ratio = Number(sqrtPriceX96) / Number(Q96);
  const raw = ratio * ratio;
  return raw * 10 ** (decimals0 - decimals1);
}

/** price (token1 per token0) -> nearest tick (floor). */
export function priceToTick(price: number): number {
  return Math.floor(Math.log(price) / Math.log(1.0001));
}

/** tick -> price (token1 per token0). */
export function tickToPrice(tick: number): number {
  return Math.pow(1.0001, tick);
}

/** Round a tick down to the pool's tick spacing (V3 ticks must align). */
export function roundTickToSpacing(tick: number, spacing: number): number {
  return Math.floor(tick / spacing) * spacing;
}

export interface QuoteInput {
  sqrtPriceX96: bigint;
  liquidity: bigint;
  /** fee tier in millionths, e.g. 500 = 0.05% */
  fee: number;
  /** input amount in the input token's smallest unit */
  amountIn: bigint;
  /** true = token0 -> token1, false = token1 -> token0 */
  zeroForOne: boolean;
}

export interface QuoteResult {
  amountOut: bigint;
  amountInAfterFee: bigint;
  feePaid: bigint;
  sqrtPriceX96After: bigint;
  /** price of token1 per token0 after the swap */
  priceAfter: number;
  /** price impact vs the pre-swap price, as a fraction (0.0026 = 0.26%) */
  priceImpact: number;
}

/**
 * Exact-input quote inside the current tick. Pure function — no RPC.
 * Throws on zero liquidity / zero input.
 */
export function quoteExactInput(q: QuoteInput): QuoteResult {
  const { sqrtPriceX96, liquidity, fee, amountIn, zeroForOne } = q;
  if (liquidity <= 0n) throw new Error("quoteExactInput: pool has no liquidity");
  if (amountIn <= 0n) throw new Error("quoteExactInput: amountIn must be > 0");
  if (sqrtPriceX96 <= 0n) throw new Error("quoteExactInput: bad sqrtPriceX96");

  const feeBig = BigInt(fee);
  const feePaid = (amountIn * feeBig) / FEE_DENOM;
  const amountInAfterFee = amountIn - feePaid;
  const priceBefore = sqrtPriceX96ToPrice(sqrtPriceX96);

  let sqrtAfter: bigint;
  let amountOut: bigint;

  if (zeroForOne) {
    // sqrtP' = (L * sqrtP * Q96) / (L * Q96 + dX * sqrtP)
    const numerator = liquidity * sqrtPriceX96 * Q96;
    const denominator = liquidity * Q96 + amountInAfterFee * sqrtPriceX96;
    sqrtAfter = numerator / denominator;
    // dY = L * (sqrtP - sqrtP') / Q96
    amountOut = (liquidity * (sqrtPriceX96 - sqrtAfter)) / Q96;
  } else {
    // sqrtP' = sqrtP + (dY * Q96) / L
    sqrtAfter = sqrtPriceX96 + (amountInAfterFee * Q96) / liquidity;
    // dX = L * Q96 * (sqrtP' - sqrtP) / (sqrtP * sqrtP')
    amountOut =
      (liquidity * Q96 * (sqrtAfter - sqrtPriceX96)) / (sqrtPriceX96 * sqrtAfter);
  }

  const priceAfter = sqrtPriceX96ToPrice(sqrtAfter);
  const priceImpact = Math.abs(priceAfter - priceBefore) / priceBefore;

  return {
    amountOut,
    amountInAfterFee,
    feePaid,
    sqrtPriceX96After: sqrtAfter,
    priceAfter,
    priceImpact,
  };
}

/**
 * Value of a V3 concentrated position (both tokens) at a given price.
 * Returns { amount0, amount1 } in smallest units, as numbers (floating point
 * is fine here — this is for PnL accounting, not for on-chain execution).
 *
 * Position defined by liquidity L and tick range [tickLower, tickUpper].
 * sqrtA = sqrt(price at tickLower), sqrtB = sqrt(price at tickUpper).
 */
export function positionAmounts(
  liquidity: number,
  tickLower: number,
  tickUpper: number,
  tickCurrent: number,
): { amount0: number; amount1: number } {
  const sqrtA = Math.sqrt(tickToPrice(tickLower));
  const sqrtB = Math.sqrt(tickToPrice(tickUpper));
  const sqrtP = Math.sqrt(tickToPrice(tickCurrent));
  let amount0 = 0;
  let amount1 = 0;
  if (sqrtP <= sqrtA) {
    // price below range: all token0
    amount0 = liquidity * (1 / sqrtA - 1 / sqrtB);
  } else if (sqrtP >= sqrtB) {
    // price above range: all token1
    amount1 = liquidity * (sqrtB - sqrtA);
  } else {
    // price inside range: both tokens
    amount0 = liquidity * (1 / sqrtP - 1 / sqrtB);
    amount1 = liquidity * (sqrtP - sqrtA);
  }
  return { amount0, amount1 };
}

/**
 * Liquidity L for a position funded with `amount0` + `amount1` (smallest
 * units, as numbers) inside [tickLower, tickUpper] at the current tick.
 * Uses the smaller of the two single-sided liquidities (the binding side).
 */
export function liquidityForAmounts(
  amount0: number,
  amount1: number,
  tickLower: number,
  tickUpper: number,
  tickCurrent: number,
): number {
  const sqrtA = Math.sqrt(tickToPrice(tickLower));
  const sqrtB = Math.sqrt(tickToPrice(tickUpper));
  const sqrtP = Math.sqrt(tickToPrice(tickCurrent));
  const l0 =
    sqrtP <= sqrtA
      ? amount0 / (1 / sqrtA - 1 / sqrtB)
      : sqrtP < sqrtB
        ? amount0 / (1 / sqrtP - 1 / sqrtB)
        : Number.POSITIVE_INFINITY;
  const l1 =
    sqrtP >= sqrtB
      ? amount1 / (sqrtB - sqrtA)
      : sqrtP > sqrtA
        ? amount1 / (sqrtP - sqrtA)
        : Number.POSITIVE_INFINITY;
  return Math.min(l0, l1);
}
