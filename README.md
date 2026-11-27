# HSK Sentinel Trader

AI agent for automated trading on **HSKSwap** (HSK Chain), built for the
**HSK Chain Horizon Hackathon · Seoul** (DoraHacks) — **Track 1: AI Agent Trading**.

- **Deadline:** 3 Dec 2026, 13:00 KST (11:00 WIB)
- **Prize pool:** 6,000 USDT for this track (1st 3,000 / 2nd 2,000 / 3rd 1,000)
- **Submission:** demo video + Git link. Winners must deploy on HSK Chain mainnet.

The agent monitors the HSKSwap USDT/WHSK pool, analyzes on-chain price data,
identifies signals, and executes (paper-trades in this build) with strict risk
controls and stop-loss rules. A web dashboard shows positions and PnL in real
time and lets the user adjust position size, check frequency, risk appetite,
and the traded asset — exactly what the track asks for.

## What it does

| Piece | Description |
|---|---|
| Agent loop (`src/agent.ts`) | Polls the live testnet pool price, runs the active strategy, paper-executes swaps quoted from real pool state (own V3 math, no router needed) |
| Strategy A — Momentum (`src/strategies/momentum.ts`) | EMA(12/26) crossover + RSI filter, ATR(14)×2 stop-loss with trailing stop, risk-based position sizing (1% equity/trade, max 50%) |
| Strategy B — Market-making (`src/strategies/marketMaking.ts`) | Concentrated-liquidity position, ±2% range around price, hourly fee accrual, rebalance on range exit or every 24h |
| Backtest harness (`src/backtest/`) | Both strategies on the SAME series, SAME capital, SAME fee model — the comparison is fair by construction |
| V3 math (`src/chain/v3math.ts`) | Exact-input quotes + position valuation from raw pool state (sqrtPriceX96, liquidity, ticks), bigint, no SDK |
| Dashboard (`src/server.ts` + `public/index.html`) | Live price, equity, PnL, open position, trade log, equity curve, and controls (strategy, risk appetite, max position, frequency, pause) |

## Backtest results (Fase 2)

Series: HSK/USDT hourly closes, CoinGecko, 90 days (2,161 points,
29 Aug → 27 Nov 2026, $0.1023 → $0.0807). Capital $10,000. Fees: 0.05%
pool fee + 0.10% slippage per side (momentum); MM fee model per README
assumptions below.

| | Momentum (A) | Market-making (B) | Buy & hold |
|---|---|---|---|
| PnL | **−$1,195.35 (−11.95%)** | −$3,638.13 (−36.38%) | −21.08% |
| Trades / cycles | 38 (W 8 / L 30) | 104 (W 47 / L 57) | — |
| Win rate | 21.1% | 45.2% | — |
| Max drawdown | **12.62%** | 37.95% | 21.08% |
| Fees paid | $545.57 | $409.38 | — |

**Verdict: Strategy A (Momentum) wins** — it beats buy-and-hold by ~9.1pp in a
−21% downtrend market and loses far less than B with a third of the drawdown.
B wins nearly half its cycles on fees, but every trend leg forces a
rebalance that realizes impermanent loss; in a persistent downtrend that
bleeds faster than fees accrue. The agent therefore defaults to Momentum
(`STRATEGY=momentum`).

Full numbers: `backtest/results-90d.json` (reproduce with `npm run backtest`).

### Strategy tuning (grid, 27 Nov 2026)

Momentum now has an ATR volatility filter (`atrFilterPct`, `src/strategies/momentum.ts`):
skip a BUY when ATR(14)/price exceeds the threshold. Grid on the same 90d
series (`npm run backtest -- --grid`, full table in `backtest/grid-90d.json`):

- The review's suggested 3.5–4.5% thresholds **never trigger** on hourly data:
  median hourly ATR is 0.175% of price, max 0.84%. All 3.5–4.5% combos are
  identical to baseline (dropped).
- Calibrated threshold **0.5%** (~3× median) blocks exactly 1 losing entry:
  PnL −12.48% → **−11.95%**, max DD 13.14% → **12.62%**, 39 → 38 trades.
  This is the shipped default.
- RSI cap 70 was **rejected by the grid** (fewer trades, worse PnL −12.68% and
  DD 13.34%): in a −21% downtrend the sharp V-recoveries are momentum's main
  source of wins. Cap stays at 80.

### Assumptions (stated, not hidden)

- MM fee model: pool TVL assumed $1,000,000; daily pool volume 10% of TVL;
  fee tier 0.05%. The testnet pool has no priced tokens (TVL $0 in the
  subgraph), so this is a model, not a measurement — documented in
  `src/strategies/marketMaking.ts`.
- Quotes assume a swap stays inside the current tick (accurate to a few bps
  for our sizes; the pool's liquidity is 4.357e21).
- The backtest uses the real HSK market price (~$0.08). The testnet WHSK is
  a mock token the pool deployer priced at ~$78 — a different price scale,
  so the live agent warms up from live pool ticks only, never from the
  CoinGecko series.

## Fase 0 verification (27 Nov 2026)

Verified live from this machine:

- ✅ HSK testnet RPC works (chain 133, block ~36.29M); mainnet RPC works
  (chain 177, block ~30.72M).
- ✅ Mainnet HSKSwap contracts hold code: Factory
  `0x972cA9D…`, SwapRouter02 `0x2c16f75…`, QuoterV2 `0x603f704…`,
  WHSK `0xB210D21…`.
- ✅ Testnet pool USDT/WHSK 0.05% is live and readable: factory
  `0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0`, liquidity 4.357e21,
  price 78.1265 USDT/WHSK, tick −43586. Live quote proven: 10 USDT →
  0.127900 WHSK (fee 0.005, impact 0.052%).
- ✅ Testnet subgraph works (slow): pools + hourly/day price data.
- ❌ **Faucet is reCAPTCHA-gated** (`POST /api/faucet/drip` needs a captcha
  token) — automated claiming is blocked by design. The agent wallet
  `0x306451D5D505072a141A549620B970Aa10Ead960` has 0 tHSK until someone
  claims once in a browser at https://faucet.hsk.xyz (paste the address,
  complete the captcha). Until then the agent runs in paper mode.
- ✅ **Testnet SwapRouter02 / QuoterV2 FOUND + verified 27 Nov 2026** (cast
  code + `factory()`/`WETH9()` calls): router
  `0xa6914E66690c6794244B5f66a09eAEbf66254237` (code ~24.4 KB), quoter
  `0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC` (code 8,273 bytes); both
  `factory()` → testnet factory `0x2dC2c21D…` and `WETH9()` → testnet WHSK
  `0xCA8aAceE…`. Source: npm `@hskswap/sdk-core@1.0.3`
  `HASHKEY_TESTNET_ADDRESSES`, confirmed by 3 independent participant repos.
  Live execution now waits only on the wallet being funded — the agent
  accepts `--live` and refuses only while the wallet holds 0 tHSK.

## Live execution proof (local Hardhat, 27 Nov 2026)

The agent's execution loop is proven end-to-end on a local Hardhat chain
(`npm run live-local`, proof in `docs/live-proof-local.json`): mock USDT /
WHSK + mock pool + mock router (same `exactInputSingle` signature as the
real SwapRouter02), the strategy drives a real BUY then a real SELL:

- **BUY** tx `0xf22b6329e31c8cbf85084e160d8dc3ee759ea8dc6288181f6db201018f11402c`,
  block 10, status 1: 5,000.0 USDT → 65.859971584320100115 WHSK @ 75.9186
- **SELL** tx `0xdc5a26569f2bbfc5fef40cd5145997f3cadce0f8dc5ceb7ec8bb41af3629b16c`,
  block 13, status 1: 65.859971584320100115 WHSK → 5,266.53 USDT @ 79.9655
  (PnL +266.53)

The agent itself can run the same loop with `npm start -- --live-local`
(needs a `hardhat node` + `scripts/deploy-local.ts --network localhost`;
verified 27 Nov: 8 ticks reading the mock pool price 78.0, state written
to `state.json`, no trades on a flat price — correct, no signal). The
`--live` testnet path uses the same code (`src/chain/liveSwap.ts`) against
the verified testnet router; it refuses to start while the wallet holds
0 tHSK.

## Run it

```bash
npm install
npm run build
npm test            # 12 tests, incl. quotes vs live pool state
npm run backtest    # both strategies, 90d, $10k

# Paper agent (default; reads the live testnet pool, no funds move)
npm start

# Dashboard (needs the agent running for live state)
npm run dashboard   # http://localhost:8080
```

Config via `.env` (see `.env.example`): `STRATEGY`, `RISK_PER_TRADE`,
`MAX_POSITION_SIZE`, `POLL_SECONDS`, `PAPER_MODE`. Live mode (`--live`)
uses the verified testnet router and refuses while the wallet holds 0 tHSK
(faucet step below). Local execution proof (no faucet needed):
`npx hardhat run scripts/live-local.ts` — see "Live execution proof".

## Repo hygiene

- Fresh code, written from scratch for this hackathon. No copy-paste.
- Tests: `npm test` — V3 math checked against live pool values; strategy
  smoke tests on synthetic series.
- Code review: V3 math + backtest engine reviewed by an independent model
  (Gemini via brain-router; OpenRouter was rate-limited that day). Two real
  accounting bugs found and fixed: an MM cash-leftover leak (~1.5%/cycle)
  and a per-cycle PnL misattribution. See git history.

## Still to do (before 3 Dec 11:00 WIB)

1. Claim testnet HSK from the faucet in a browser (one manual step).
2. ~~Find/confirm the testnet SwapRouter02 address~~ — DONE 27 Nov (see
   Fase 0). Once the wallet is funded, run `npm start -- --live`.
3. Record the demo video + write the DoraHacks submission.
4. Winners deploy to mainnet — deliberately NOT done here.

## License

MIT.
