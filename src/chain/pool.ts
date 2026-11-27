/**
 * Live reads of the HSKSwap USDT/WHSK pool on HSK Chain testnet.
 * Read-only: no transactions, no signing.
 */
import { Contract, JsonRpcProvider } from "ethers";
import { POOL_ABI, TESTNET, TESTNET_CONTRACTS } from "../config.js";
import { quoteExactInput, sqrtPriceX96ToPrice, type QuoteResult } from "./v3math.js";

export interface PoolState {
  address: string;
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
  fee: number;
  tickSpacing: number;
  /** WHSK per USDT (token1 per token0) */
  priceWhskPerUsdt: number;
  /** USDT per WHSK */
  priceUsdtPerWhsk: number;
  fetchedAt: number;
}

export class PoolReader {
  private provider: JsonRpcProvider;
  private pool: Contract;

  constructor(rpcUrl: string = TESTNET.rpcUrl) {
    this.provider = new JsonRpcProvider(rpcUrl);
    this.pool = new Contract(
      TESTNET_CONTRACTS.poolUsdtWhsk005,
      POOL_ABI,
      this.provider,
    );
  }

  async chainId(): Promise<number> {
    return Number((await this.provider.getNetwork()).chainId);
  }

  async read(): Promise<PoolState> {
    const [slot0, liquidity, fee, spacing] = await Promise.all([
      this.pool.slot0(),
      this.pool.liquidity(),
      this.pool.fee(),
      this.pool.tickSpacing(),
    ]);
    const sqrtPriceX96 = slot0[0] as bigint;
    const tick = Number(slot0[1]);
    const priceWhskPerUsdt = sqrtPriceX96ToPrice(sqrtPriceX96, 18, 18);
    return {
      address: TESTNET_CONTRACTS.poolUsdtWhsk005,
      sqrtPriceX96,
      tick,
      liquidity: liquidity as bigint,
      fee: Number(fee),
      tickSpacing: Number(spacing),
      priceWhskPerUsdt,
      priceUsdtPerWhsk: 1 / priceWhskPerUsdt,
      fetchedAt: Date.now(),
    };
  }

  /**
   * Quote a swap against live pool state (single-tick math, see v3math.ts).
   * @param amountInUsdt human units (e.g. 10 = 10 USDT) when zeroForOne
   */
  async quoteUsdtToWhsk(amountInUsdt: number): Promise<QuoteResult> {
    const state = await this.read();
    const amountIn = BigInt(Math.round(amountInUsdt * 1e18));
    return quoteExactInput({
      sqrtPriceX96: state.sqrtPriceX96,
      liquidity: state.liquidity,
      fee: state.fee,
      amountIn,
      zeroForOne: true,
    });
  }

  async quoteWhskToUsdt(amountInWhsk: number): Promise<QuoteResult> {
    const state = await this.read();
    const amountIn = BigInt(Math.round(amountInWhsk * 1e18));
    return quoteExactInput({
      sqrtPriceX96: state.sqrtPriceX96,
      liquidity: state.liquidity,
      fee: state.fee,
      amountIn,
      zeroForOne: false,
    });
  }
}
