# HSK Sentinel Trader — Demo Video Narration

English narration, natural neural voice (Helio, default). One segment per video scene.
Numbers are spelled out as they should sound. All figures verified against
`backtest/results-90d.json` and `docs/live-proof-local.json`:

- Momentum: PnL −11.95% (−$1,195.35 of $10,000), 38 trades, 8 wins / 30 losses,
  win rate 21.1%, max drawdown 12.62%, fees $545.57. Series 2026-08-29 → 2026-11-27, 2160 hourly points.
- Market-making: PnL −36.38%, 104 trades, 47 wins / 57 losses, win rate 45.2%, max DD 37.95%.
- Buy-and-hold on the same series: first $0.10229 → last $0.08073 = −21.08%.
- Live proof (Hardhat local, chain 31337): BUY 5,000 USDT → 65.85997 WHSK
  (tx 0xf22b6329e31c8cbf85084e160d8dc3ee759ea8dc6288181f6db201018f11402c, block 10, status 1);
  SELL 65.85997 WHSK → 5,266.53 USDT
  (tx 0xdc5a26569f2bbfc5fef40cd5145997f3cadce0f8dc5ceb7ec8bb41af3629b16c, block 13, status 1);
  PnL +$266.53.

## Segment 1 — Intro

Meet HSK Sentinel Trader — an autonomous AI trading agent built for the HSK Chain Horizon Hackathon in Seoul. It trades on HSKSwap, the decentralized exchange on HSK Chain testnet, watching the market around the clock, and executing on its own.

## Segment 2 — Dashboard live

Everything the agent does shows up live on its dashboard. Price, equity, profit and loss, cash, and holdings update in real time. From the controls, you pick the strategy, set your risk appetite, cap the position size, and choose how often it checks the market. In paper mode, no funds move — every fill is simulated against live pool quotes.

## Segment 3 — Two strategies, honest backtest

Sentinel Trader runs two strategies. Momentum rides the trend with a trailing stop loss. Market making earns fees as a concentrated liquidity provider. We backtested both over ninety days of hourly prices, starting from ten thousand dollars. The market fell twenty-one percent. Momentum lost just under twelve percent — eight wins out of thirty-eight trades, worst drawdown twelve point six percent — beating a simple buy and hold by about nine points. Market making lost thirty-six percent. This is a story about managing risk, not a promise of profit.

## Segment 4 — Execution proof

And the execution loop is real. On a local Hardhat chain, the agent bought five thousand dollars of WHSK, then sold it back — sixty-five point eight six WHSK in, five thousand two hundred sixty-six dollars out: a gain of two hundred sixty-six dollars on the proof run. Every trade is also logged on chain by the TradeLogger contract — owner-only writes, events for indexing — ready to deploy.

## Segment 5 — Closing

HSK Sentinel Trader is open source, at github dot com slash naplex666 slash hsk-sentinel-trader. Built for the HSK Chain Horizon Hackathon Seoul.
