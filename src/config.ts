/**
 * HSK Sentinel Trader — network + contract configuration.
 *
 * All addresses below were verified live on 2026-11-27:
 *  - testnet RPC chain 133, block ~36.29M; mainnet RPC chain 177, block ~30.72M
 *  - mainnet Factory/Router/Quoter/WHSK all hold contract code (cast code)
 *  - testnet pool USDT/WHSK 0.05% is live: factory 0x2dC2c21D...,
 *    liquidity 4.357e21, price 78.1265 USDT per WHSK (0.0128 WHSK/USDT),
 *    tick -43586. NOTE: the testnet WHSK is a mock token priced at ~$78 by
 *    the pool deployer — it is NOT the real HSK market price (~$0.08).
 *
 * Testnet SwapRouter02 / QuoterV2: FOUND + verified live 2026-11-27
 * (cast code + factory()/WETH9() calls): router 0xa6914E66… (code ~24.4 KB),
 * quoter 0x73820d9e… (code 8,273 bytes); both factory() -> testnet factory
 * 0x2dC2c21D… and WETH9() -> testnet WHSK 0xCA8aAceE…. Source:
 * npm @hskswap/sdk-core@1.0.3 HASHKEY_TESTNET_ADDRESSES, confirmed by 3
 * independent participant repos. Live execution therefore only waits on
 * the agent wallet being funded (faucet is reCAPTCHA-gated) — see README.
 */

export interface NetworkConfig {
  chainId: number;
  rpcUrl: string;
  explorer: string;
}

export const TESTNET: NetworkConfig = {
  chainId: 133,
  rpcUrl: process.env.HSK_TESTNET_RPC ?? "https://testnet.hsk.xyz",
  explorer: "https://testnet-explorer.hsk.xyz",
};

export const MAINNET: NetworkConfig = {
  chainId: 177,
  rpcUrl: "https://mainnet.hsk.xyz",
  explorer: "https://hashkey.blockscout.com",
};

/** HSKSwap (Uniswap V3 fork) — mainnet, verified to hold code. */
export const MAINNET_CONTRACTS = {
  factory: "0x972cA9D1662F5e029cD18327D29026532E84c742",
  swapRouter02: "0x2c16f75b95Cf1390c328aB70e2CEE7f4b80bD8F3",
  quoterV2: "0x603f70466fDdbE3F238220B9a74FFF419a2BbFDD",
  whsk: "0xB210D2120d57b758EE163cFfb43e73728c471Cf1",
} as const;

/** HSKSwap — testnet, read live from the USDT/WHSK pool on 2026-11-27. */
export const TESTNET_CONTRACTS = {
  factory: "0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0",
  /** Verified 2026-11-27 via cast: code ~24.4 KB, factory()/WETH9() match. */
  swapRouter02: "0xa6914E66690c6794244B5f66a09eAEbf66254237",
  /** Verified 2026-11-27 via cast: code 8,273 bytes, factory()/WETH9() match. */
  quoterV2: "0x73820d9eE5Bf1BfcD429580320FC7A374E8fa1cC",
  poolUsdtWhsk005: "0xff2b7e501c870980bf5641b4a70d0f9fb0f6f6ab",
  usdt: "0x98B6173A8B7DFc52ce8bc88f1184a918A1CCaa4F",
  whsk: "0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6",
  poolFee: 500, // 0.05%
} as const;

export const POOL_ABI = [
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
] as const;

export const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
] as const;

/** Uniswap V3 SwapRouter02 — exactInputSingle (same shape on testnet). */
export const SWAP_ROUTER_ABI = [
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
  "function factory() view returns (address)",
  "function WETH9() view returns (address)",
] as const;

export interface AgentSettings {
  /** paper = simulate fills from pool quotes; live = send real testnet txs */
  paperMode: boolean;
  strategy: "momentum" | "marketmaking";
  /** fraction of equity risked per momentum trade (0.01 = 1%) */
  riskPerTrade: number;
  /** max fraction of equity in one position (0..1) */
  maxPositionSize: number;
  /** seconds between agent loop ticks */
  pollSeconds: number;
  /** starting paper capital in USDT */
  paperCapitalUsdt: number;
}

export function loadSettings(): AgentSettings {
  return {
    paperMode: (process.env.PAPER_MODE ?? "true") !== "false",
    strategy: (process.env.STRATEGY as AgentSettings["strategy"]) ?? "momentum",
    riskPerTrade: Number(process.env.RISK_PER_TRADE ?? 0.01),
    maxPositionSize: Number(process.env.MAX_POSITION_SIZE ?? 0.5),
    pollSeconds: Number(process.env.POLL_SECONDS ?? 60),
    paperCapitalUsdt: Number(process.env.PAPER_CAPITAL_USDT ?? 10_000),
  };
}
