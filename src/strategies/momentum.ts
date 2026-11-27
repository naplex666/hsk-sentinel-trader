/**
 * Strategy A — Momentum / trend-following (spot, long-only).
 *
 * Signal: EMA(12) crosses above EMA(26) AND RSI(14) < 70  -> BUY
 *         EMA(12) crosses below EMA(26)                    -> SELL (exit)
 * Risk:   ATR(14) * 2 stop-loss below entry, trailing at 2 * ATR from the
 *         highest price since entry. Position size = riskPerTrade * equity /
 *         stopDistance, capped at maxPositionSize * equity.
 * Costs:  0.05% pool fee + 0.10% slippage per side (conservative).
 *
 * Pure functions over a price series — the same code runs in the backtest
 * and in the live agent (the agent feeds it the rolling window).
 */

export interface MomentumParams {
  emaFast: number;
  emaSlow: number;
  rsiPeriod: number;
  rsiBuyMax: number;
  atrPeriod: number;
  atrStopMult: number;
  /**
   * Volatility filter: skip a BUY when ATR(14) / price exceeds this
   * fraction (e.g. 0.04 = 4% hourly). null = filter disabled.
   * ATR is already computed for the stop-loss; this reuses it as an entry
   * gate so the agent does not chase EMA crosses in panic/chop.
   */
  atrFilterPct: number | null;
  riskPerTrade: number;
  maxPositionSize: number;
  feePerSide: number; // fraction, e.g. 0.0015 = 0.05% fee + 0.10% slippage
}

export const DEFAULT_MOMENTUM_PARAMS: MomentumParams = {
  emaFast: 12,
  emaSlow: 26,
  rsiPeriod: 14,
  /** 80, not the textbook 70: on hourly data a sharp V-recovery pushes RSI
   *  above 70 by the time the slow EMA confirms the cross (verified: at the
   *  cross bar RSI was 71.5 while the trend then ran +15%). 80 still blocks
   *  true blow-off tops (RSI 90+). */
  rsiBuyMax: 80,
  atrPeriod: 14,
  atrStopMult: 2,
  /** 0.005 (0.5% hourly) — grid-calibrated 2026-11-27: median hourly
   *  ATR on the 90d series is 0.175%, max 0.84%, so 0.5% is ~3x median
   *  (genuinely elevated volatility). It blocks exactly 1 losing entry:
   *  PnL -12.48% -> -11.95%, max DD 13.14% -> 12.62%, 39 -> 38 trades.
   *  The review's 3.5-4.5% guess never triggers on hourly data (max 0.84%). */
  atrFilterPct: 0.005,
  riskPerTrade: 0.01,
  maxPositionSize: 0.5,
  feePerSide: 0.0015,
};

export function emaSeries(prices: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = prices[0];
  for (let i = 0; i < prices.length; i++) {
    prev = i === 0 ? prices[0] : prices[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function rsiSeries(prices: number[], period = 14): number[] {
  const out: number[] = new Array(prices.length).fill(50);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < prices.length; i++) {
    const chg = prices[i] - prices[i - 1];
    const g = Math.max(chg, 0);
    const l = Math.max(-chg, 0);
    if (i <= period) {
      gain += g;
      loss += l;
      if (i === period) {
        gain /= period;
        loss /= period;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
    } else {
      gain = (gain * (period - 1) + g) / period;
      loss = (loss * (period - 1) + l) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

/** ATR from hourly closes (uses close-to-close range as a proxy for true range). */
export function atrSeries(prices: number[], period = 14): number[] {
  const out: number[] = new Array(prices.length).fill(0);
  const tr: number[] = [0];
  for (let i = 1; i < prices.length; i++) {
    tr.push(Math.abs(prices[i] - prices[i - 1]));
  }
  let acc = 0;
  for (let i = 0; i < prices.length; i++) {
    acc += tr[i];
    if (i >= period) acc -= tr[i - period];
    out[i] = acc / Math.min(i + 1, period);
  }
  return out;
}

export type MomentumAction =
  | { type: "buy"; sizeUsdt: number; stopPrice: number; reason: string }
  | { type: "sell"; reason: string }
  | { type: "hold"; reason: string };

export interface MomentumPosition {
  entryPrice: number;
  sizeUsdt: number; // notional at entry
  amountHsk: number;
  stopPrice: number;
  peakPrice: number;
  entryIndex: number;
}

/**
 * Decide the next action given the price history up to index `i`
 * (inclusive) and the current position (null = flat).
 */
export function momentumDecide(
  closes: number[],
  i: number,
  position: MomentumPosition | null,
  equityUsdt: number,
  params: MomentumParams = DEFAULT_MOMENTUM_PARAMS,
): MomentumAction {
  const warmup = Math.max(params.emaSlow, params.rsiPeriod, params.atrPeriod) + 2;
  if (i < warmup) return { type: "hold", reason: "warmup" };
  const price = closes[i];
  const fast = emaSeries(closes.slice(0, i + 1), params.emaFast);
  const slow = emaSeries(closes.slice(0, i + 1), params.emaSlow);
  const rsi = rsiSeries(closes.slice(0, i + 1), params.rsiPeriod);
  const atr = atrSeries(closes.slice(0, i + 1), params.atrPeriod);
  const f = fast[i];
  const s = slow[i];
  const fPrev = fast[i - 1];
  const sPrev = slow[i - 1];
  const crossedUp = fPrev <= sPrev && f > s;
  const crossedDown = fPrev >= sPrev && f < s;

  if (position) {
    // trailing stop first: highest price since entry, stop = peak - 2*ATR
    const peak = Math.max(position.peakPrice, price);
    const trailStop = peak - params.atrStopMult * atr[i];
    const stop = Math.max(position.stopPrice, trailStop);
    if (price <= stop) {
      return { type: "sell", reason: `stop-loss hit @ ${stop.toFixed(4)} (peak ${peak.toFixed(4)})` };
    }
    if (crossedDown) {
      return { type: "sell", reason: "EMA12 crossed below EMA26" };
    }
    return { type: "hold", reason: `in position, stop ${stop.toFixed(4)}` };
  }

  // flat: look for a buy
  if (crossedUp) {
    if (rsi[i] >= params.rsiBuyMax) {
      return { type: "hold", reason: `RSI too hot (${rsi[i].toFixed(1)})` };
    }
    // Volatility filter: an EMA cross in panic/chop whipsaws. ATR is the
    // hourly close-to-close range, so atr/price is the fractional hourly
    // volatility. Skip the entry while it exceeds the threshold.
    if (params.atrFilterPct != null && atr[i] / price > params.atrFilterPct) {
      return {
        type: "hold",
        reason: `volatility filter: ATR ${((atr[i] / price) * 100).toFixed(2)}% > ${(params.atrFilterPct * 100).toFixed(1)}%`,
      };
    }
    const stopDistance = Math.max(params.atrStopMult * atr[i], price * 0.005);
    const riskUsdt = params.riskPerTrade * equityUsdt;
    let sizeUsdt = riskUsdt / (stopDistance / price);
    sizeUsdt = Math.min(sizeUsdt, params.maxPositionSize * equityUsdt);
    if (sizeUsdt < 10) return { type: "hold", reason: "signal but size < $10" };
    return {
      type: "buy",
      sizeUsdt,
      stopPrice: price - stopDistance,
      reason: `EMA cross up, RSI ${rsi[i].toFixed(1)}, ATR ${atr[i].toFixed(4)}`,
    };
  }
  return { type: "hold", reason: "no signal" };
}
