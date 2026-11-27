/**
 * Shared swap execution for the live modes (--live on HSK testnet and
 * --live-local against the Hardhat mocks). One code path, two routers:
 * the real HSKSwap SwapRouter02 on testnet and MockRouter locally — both
 * expose the same exactInputSingle signature (see SWAP_ROUTER_ABI).
 *
 * amountOut is measured from the wallet's token balance delta, not from
 * the call's return value, so the proof is the on-chain movement itself.
 */
import { Contract, type Signer } from "ethers";
import { ERC20_ABI, SWAP_ROUTER_ABI } from "../config.js";

/** A signer with a synchronously-readable address (ethers Wallet and the
 *  HardhatEthersSigner both qualify). */
export type SwapSigner = Signer & { address: string };

export interface SwapRequest {
  routerAddress: string;
  tokenIn: string;
  tokenOut: string;
  fee: number;
  amountIn: bigint; // raw token units
  amountOutMinimum: bigint;
}

export interface SwapResult {
  txHash: string;
  blockNumber: number;
  status: number;
  amountOut: bigint; // raw token units, measured from balance delta
  /** Nonce to use for the caller's NEXT tx from this wallet. */
  nextNonce: number;
}

export async function tokenBalance(
  tokenAddress: string,
  holder: string,
  wallet: SwapSigner,
): Promise<bigint> {
  const token = new Contract(tokenAddress, ERC20_ABI, wallet);
  return (await token.balanceOf(holder)) as bigint;
}

async function ensureAllowance(
  wallet: SwapSigner,
  tokenAddress: string,
  spender: string,
  amount: bigint,
  nonce: number,
): Promise<number> {
  const token = new Contract(tokenAddress, ERC20_ABI, wallet);
  const current = (await token.allowance(wallet.address, spender)) as bigint;
  if (current < amount) {
    const tx = await token.approve(spender, amount, { nonce });
    await tx.wait();
    return nonce + 1;
  }
  return nonce;
}

export async function executeExactInputSingle(
  wallet: SwapSigner,
  req: SwapRequest,
  startNonce?: number,
): Promise<SwapResult> {
  const outBefore = await tokenBalance(req.tokenOut, wallet.address, wallet);
  // Nonces are assigned explicitly: back-to-back txs from one wallet can
  // otherwise reuse a stale cached nonce (seen live on the Hardhat
  // in-process network: approve mined at nonce 0, swap re-sent with 0).
  // Callers doing rapid successive swaps pass startNonce (chained from the
  // previous result's nextNonce); otherwise the chain is queried once.
  let nonce = startNonce ?? (await wallet.getNonce("latest"));
  nonce = await ensureAllowance(wallet, req.tokenIn, req.routerAddress, req.amountIn, nonce);
  const router = new Contract(req.routerAddress, SWAP_ROUTER_ABI, wallet);
  const tx = await router.exactInputSingle(
    {
      tokenIn: req.tokenIn,
      tokenOut: req.tokenOut,
      fee: req.fee,
      recipient: wallet.address,
      amountIn: req.amountIn,
      amountOutMinimum: req.amountOutMinimum,
      sqrtPriceLimitX96: 0,
    },
    { nonce },
  );
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) {
    throw new Error(`swap tx failed: ${tx.hash} status=${receipt?.status}`);
  }
  const outAfter = await tokenBalance(req.tokenOut, wallet.address, wallet);
  return {
    txHash: receipt.hash,
    blockNumber: receipt.blockNumber,
    status: receipt.status,
    amountOut: outAfter - outBefore,
    nextNonce: nonce + 1,
  };
}
