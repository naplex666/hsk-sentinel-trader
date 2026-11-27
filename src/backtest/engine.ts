/**
 * Shared backtest harness — both strategies run on the SAME series, the
 * SAME starting capital, the SAME fee model. The only thing that differs
 * is the strategy logic, so the comparison is fair.
 */
import type { PricePoint } from "../chain/priceFeed.js";
import {
  DEFAULT_MOMENTUM_PARAMS,
  momentumDecide,
  type MomentumParams,
  type MomentumPosition,
} from "../strategies/momentum.js";
import {
  DEFAULT_MM_PARAMS,
  mmHourlyFees,
  mmInRange,
  mmOpen,
  mmValue,
  type MarketMakingParams,
} from "../strategies/marketMaking.js";

export interface TradeRecord {
  index: number;
  time: string;
  side: "BUY" | "SELL" | "REBALANCE";
  price: number;
  sizeUsdt: number;
  reason: string;
  pnlUsdt?: number;
}

export interface BacktestResult {
  strategy: string;
  points: number;
  startCapitalUsdt: number;
  endEquityUsdt: number;
  pnlUsdt: number;
  pnlPct: number;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  maxDrawdownPct: number;
  sharpeHourly: number;
  feesPaidUsdt: number;
  equityCurve: { t: number; equity: number }[];
  tradeLog: TradeRecord[];
}

function maxDrawdown(equity: number[]): number {
  let peak = equity[0];
  let worst = 0;
  for (const e of equity) {
    if (e > peak) peak = e;
    const dd = (peak - e) / peak;
    if (dd > worst) worst = dd;
  }
  return worst * 100;
}

function sharpeHourly(returns: number[]): number {
  if (returns.length < 2) return 0;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const sd = Math.sqrt(
    returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length - 1),
  );
  return sd === 0 ? 0 : (mean / sd) * Math.sqrt(24 * 365);
}

export function backtestMomentum(
  series: PricePoint[],
  capitalUsdt: number,
  params: MomentumParams = DEFAULT_MOMENTUM_PARAMS,
): BacktestResult {
  const closes = series.map((p) => p.close);
  let cash = capitalUsdt;
  let position: MomentumPosition | null = null;
  let feesPaid = 0;
  let wins = 0;
  let losses = 0;
  const equityCurve: { t: number; equity: number }[] = [];
  const tradeLog: TradeRecord[] = [];
  const hourlyReturns: number[] = [];

  for (let i = 0; i < closes.length; i++) {
    const price = closes[i];
    // mark to market (pre-action, for the decision only)
    let equity = cash + (position ? position.amountHsk * price : 0);
    const action = momentumDecide(closes, i, position, equity, params);
    if (action.type === "buy" && !position) {
      const fee = action.sizeUsdt * params.feePerSide;
      const sizeAfterFee = action.sizeUsdt - fee;
      const amountHsk = sizeAfterFee / price;
      cash -= action.sizeUsdt;
      feesPaid += fee;
      position = {
        entryPrice: price,
        sizeUsdt: action.sizeUsdt,
        amountHsk,
        stopPrice: action.stopPrice,
        peakPrice: price,
        entryIndex: i,
      };
      tradeLog.push({
        index: i,
        time: new Date(series[i].t).toISOString(),
        side: "BUY",
        price,
        sizeUsdt: action.sizeUsdt,
        reason: action.reason,
      });
    } else if (action.type === "sell" && position) {
      const proceeds = position.amountHsk * price;
      const fee = proceeds * params.feePerSide;
      const net = proceeds - fee;
      feesPaid += fee;
      const pnl = net - position.sizeUsdt;
      if (pnl > 0) wins++;
      else losses++;
      cash += net;
      tradeLog.push({
        index: i,
        time: new Date(series[i].t).toISOString(),
        side: "SELL",
        price,
        sizeUsdt: net,
        reason: action.reason,
        pnlUsdt: pnl,
      });
      position = null;
    } else if (position && price > position.peakPrice) {
      position.peakPrice = price;
    }
    equity = cash + (position ? position.amountHsk * price : 0);
    equityCurve.push({ t: series[i].t, equity });
    // hourly return measured on POST-action equity (review fix: the old code
    // measured it pre-action, a one-step offset in the Sharpe calc)
    if (i > 0) {
      const prevEquity = equityCurve[i - 1].equity;
      hourlyReturns.push((equity - prevEquity) / prevEquity);
    }
  }
  // close any open position at the last price (for comparability)
  if (position) {
    const price = closes[closes.length - 1];
    const proceeds = position.amountHsk * price;
    const fee = proceeds * params.feePerSide;
    feesPaid += fee;
    const pnl = proceeds - fee - position.sizeUsdt;
    if (pnl > 0) wins++;
    else losses++;
    tradeLog.push({
      index: closes.length - 1,
      time: new Date(series[closes.length - 1].t).toISOString(),
      side: "SELL",
      price,
      sizeUsdt: proceeds - fee,
      reason: "close at end of backtest",
      pnlUsdt: pnl,
    });
    cash += proceeds - fee;
    position = null;
    equityCurve[equityCurve.length - 1].equity = cash;
  }

  const endEquity = equityCurve[equityCurve.length - 1].equity;
  const trades = wins + losses;
  return {
    strategy: "momentum",
    points: closes.length,
    startCapitalUsdt: capitalUsdt,
    endEquityUsdt: endEquity,
    pnlUsdt: endEquity - capitalUsdt,
    pnlPct: ((endEquity - capitalUsdt) / capitalUsdt) * 100,
    trades,
    wins,
    losses,
    winRatePct: trades === 0 ? 0 : (wins / trades) * 100,
    maxDrawdownPct: maxDrawdown(equityCurve.map((e) => e.equity)),
    sharpeHourly: sharpeHourly(hourlyReturns),
    feesPaidUsdt: feesPaid,
    equityCurve,
    tradeLog,
  };
}

export function backtestMarketMaking(
  series: PricePoint[],
  capitalUsdt: number,
  params: MarketMakingParams = DEFAULT_MM_PARAMS,
): BacktestResult {
  const closes = series.map((p) => p.close);
  let position = mmOpen(capitalUsdt, closes[0], 0, params);
  // Cash tracks the undeployed side: liquidityForAmounts takes the min of
  // the two single-sided liquidities, so a centered position deploys ~98.5%
  // of its funding — the rest stays cash. (Before this fix the leftover was
  // silently dropped at every rebalance, a ~1.5%/cycle accounting leak.)
  let cash = capitalUsdt - mmValue(position, closes[0]);
  let feesEarned = 0;
  let feesPaid = 0;
  let wins = 0;
  let losses = 0;
  const equityCurve: { t: number; equity: number }[] = [];
  const tradeLog: TradeRecord[] = [];
  const hourlyReturns: number[] = [];

  const closeAndReopen = (i: number, reason: string) => {
    const price = closes[i];
    const value = mmValue(position, price);
    // Cycle PnL is measured against the DEPLOYED value only: the idle cash
    // leftover never left the wallet, so it must not count as a loss.
    const cyclePnl = value + position.feesEarnedUsd - position.deployedValueUsd;
    if (cyclePnl > 0) wins++;
    else losses++;
    const fee = value * params.rebalanceFee;
    feesPaid += fee;
    tradeLog.push({
      index: i,
      time: new Date(series[i].t).toISOString(),
      side: "REBALANCE",
      price,
      sizeUsdt: value - fee,
      reason: `${reason} (cycle PnL ${cyclePnl >= 0 ? "+" : ""}${cyclePnl.toFixed(2)})`,
      pnlUsdt: cyclePnl,
    });
    // Fees earned + closed value flow back into the pot (minus the swap fee).
    const total = cash + value + position.feesEarnedUsd - fee;
    feesEarned += position.feesEarnedUsd;
    position = mmOpen(total, price, i, params);
    cash = total - mmValue(position, price);
  };

  for (let i = 0; i < closes.length; i++) {
    const price = closes[i];
    if (i > 0) {
      // hourly fee accrual while in range
      if (mmInRange(position, price)) {
        position.feesEarnedUsd += mmHourlyFees(
          mmValue(position, price),
          params,
        );
      }
      // rebalance: out of range, or scheduled
      const outOfRange = !mmInRange(position, price);
      const scheduled = i - position.openedAtIndex >= params.rebalanceHours;
      if (outOfRange || scheduled) {
        closeAndReopen(i, outOfRange ? "price left range" : "scheduled rebalance");
      }
    }
    const equity = cash + mmValue(position, price) + position.feesEarnedUsd;
    if (i > 0) {
      const prevEquity = equityCurve[i - 1].equity;
      hourlyReturns.push((equity - prevEquity) / prevEquity);
    }
    equityCurve.push({ t: series[i].t, equity });
  }
  // final mark: close at last price (fees kept)
  const lastPrice = closes[closes.length - 1];
  const finalValue = cash + mmValue(position, lastPrice) + position.feesEarnedUsd;
  feesEarned += position.feesEarnedUsd;

  const endEquity = finalValue;
  const trades = wins + losses;
  return {
    strategy: "marketmaking",
    points: closes.length,
    startCapitalUsdt: capitalUsdt,
    endEquityUsdt: endEquity,
    pnlUsdt: endEquity - capitalUsdt,
    pnlPct: ((endEquity - capitalUsdt) / capitalUsdt) * 100,
    trades,
    wins,
    losses,
    winRatePct: trades === 0 ? 0 : (wins / trades) * 100,
    maxDrawdownPct: maxDrawdown(equityCurve.map((e) => e.equity)),
    sharpeHourly: sharpeHourly(hourlyReturns),
    feesPaidUsdt: feesPaid,
    equityCurve,
    tradeLog,
  };
}
