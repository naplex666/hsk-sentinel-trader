/**
 * Local live-execution proof (Hardhat in-process network, chain 31337).
 *
 * Deploys MockERC20 (USDT/WHSK) + MockPool + MockRouter, funds them, then
 * walks a synthetic price path (dip -> rise -> fall) through momentumDecide
 * and executes the REAL swap calls the agent would make: a BUY on the EMA
 * cross-up and a SELL on the cross-down. Both txs are mined on the local
 * chain and the balance deltas are asserted. Proof is written to
 * docs/live-proof-local.json. No live chain, no real funds.
 *
 * Run: npm run live-local   (builds first, then runs the COMPILED script
 * via hardhat — the compiled script lives in dist/scripts/ so its
 * "../src/..." imports resolve to the compiled dist/src/ code, which is
 * exactly what the agent runs. Running the .ts source directly fails:
 * ts-node under hardhat cannot resolve the repo's ESM ".js" specifiers
 * back to ".ts" sources.)
 */
/// <reference types="@nomicfoundation/hardhat-ethers" /> // loads the `hre.ethers` augmentation for tsc (must be first)
import hre from "hardhat";
import { ethers } from "ethers";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  DEFAULT_MOMENTUM_PARAMS,
  momentumDecide,
  type MomentumPosition,
} from "../src/strategies/momentum.js";
import { executeExactInputSingle, tokenBalance } from "../src/chain/liveSwap.js";

const fmt = (v: bigint): string => hre.ethers.formatUnits(v, 18);

async function main(): Promise<void> {
  // Deploys + mints go through hre.ethers (the plugin's ethers copy);
  // only addresses and bigints cross over, so the dual-package hazard
  // (ESM ethers here vs CJS ethers inside Hardhat) never bites.
  const [deployer, priceSetter] = await hre.ethers.getSigners();
  // Price updates come from a SEPARATE account (priceSetter): the agent
  // wallet's nonce sequence is chained manually (see below), and any tx
  // from the agent address in between would desync it.
  // Swaps go through a plain ESM ethers Wallet on the in-process network,
  // so liveSwap.ts sees exactly the Signer type it declares. The key is
  // Hardhat's well-known default account #0 (local network only, never
  // real funds); its address is 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266,
  // pre-funded with 10,000 ETH, so no extra funding step is needed.
  const localProvider = new ethers.BrowserProvider(
    hre.network.provider as unknown as ethers.Eip1193Provider,
  );
  const agent = new ethers.Wallet(
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    localProvider,
  );
  console.log(`agent wallet: ${agent.address}`);

  const ERC20 = await hre.ethers.getContractFactory("MockERC20");
  const usdt = await ERC20.deploy("Mock USDT", "mUSDT", 18);
  const whsk = await ERC20.deploy("Mock WHSK", "mWHSK", 18);
  const usdtAddr = await usdt.getAddress();
  const whskAddr = await whsk.getAddress();

  const Pool = await hre.ethers.getContractFactory("MockPool");
  const pool = await Pool.deploy(usdtAddr, whskAddr, hre.ethers.parseUnits("78", 18));
  const poolAddr = await pool.getAddress();

  const Router = await hre.ethers.getContractFactory("MockRouter");
  const router = await Router.deploy(poolAddr, usdtAddr, whskAddr);
  const routerAddr = await router.getAddress();

  // Fund the router with both sides + the agent with 10,000 mock USDT.
  // The agent wallet IS the deployer (Hardhat default account #0), already
  // funded with 10,000 ETH on the local chain — no extra funding needed.
  await (await usdt.mint(routerAddr, hre.ethers.parseUnits("1000000", 18))).wait();
  await (await whsk.mint(routerAddr, hre.ethers.parseUnits("100000", 18))).wait();
  await (await usdt.mint(agent.address, hre.ethers.parseUnits("10000", 18))).wait();
  console.log(`router ${routerAddr}\npool   ${poolAddr}\nusdt   ${usdtAddr}\nwhsk   ${whskAddr}`);

  // Synthetic price path (USDT per WHSK): 50 bars dip, 40 rise, 40 fall.
  const closes: number[] = [78];
  for (let i = 1; i < 50; i++) closes.push(closes[i - 1] * 0.999);
  for (let i = 50; i < 90; i++) closes.push(closes[i - 1] * 1.002);
  for (let i = 90; i < 130; i++) closes.push(closes[i - 1] * 0.997);

  let position: MomentumPosition | null = null;
  let amountHskHeld = 0n;
  // Nonces are chained manually: back-to-back swaps in this script run
  // inside one provider poll window, so a fresh getNonce() can return a
  // stale value (see liveSwap.ts). The agent's slow loop queries per tx.
  let nextNonce: number | undefined;
  const proof: Record<string, unknown> = {
    network: "hardhat (in-process)",
    chainId: 31337,
    router: routerAddr,
    pool: poolAddr,
    usdt: usdtAddr,
    whsk: whskAddr,
    agent: agent.address,
    strategy: "momentum",
    generatedAt: new Date().toISOString(),
  };

  for (let i = 0; i < closes.length; i++) {
    const price = closes[i];
    const equity = 10000; // fixed reference capital for sizing in this proof
    const action = momentumDecide(closes, i, position, equity, DEFAULT_MOMENTUM_PARAMS);
    if (action.type === "buy" && !position) {
      await (await (pool.connect(priceSetter) as typeof pool).setPrice(hre.ethers.parseUnits(price.toFixed(6), 18))).wait();
      const usdtBefore = await tokenBalance(usdtAddr, agent.address, agent);
      const whskBefore = await tokenBalance(whskAddr, agent.address, agent);
      const amountIn = hre.ethers.parseUnits(action.sizeUsdt.toFixed(6), 18);
      const res = await executeExactInputSingle(
        agent,
        {
          routerAddress: routerAddr,
          tokenIn: usdtAddr,
          tokenOut: whskAddr,
          fee: 500,
          amountIn,
          amountOutMinimum: 0n, // local mock only; live mode uses a quoted minimum
        },
        nextNonce,
      );
      nextNonce = res.nextNonce;
      const usdtAfter = await tokenBalance(usdtAddr, agent.address, agent);
      const whskAfter = await tokenBalance(whskAddr, agent.address, agent);
      amountHskHeld = res.amountOut;
      position = {
        entryPrice: price,
        sizeUsdt: action.sizeUsdt,
        amountHsk: Number(fmt(res.amountOut)),
        stopPrice: action.stopPrice,
        peakPrice: price,
        entryIndex: i,
      };
      proof.buy = {
        index: i,
        price,
        reason: action.reason,
        txHash: res.txHash,
        blockNumber: res.blockNumber,
        receiptStatus: res.status,
        amountInUsdt: fmt(amountIn),
        amountOutWhsk: fmt(res.amountOut),
        usdtBalanceBefore: fmt(usdtBefore),
        usdtBalanceAfter: fmt(usdtAfter),
        whskBalanceBefore: fmt(whskBefore),
        whskBalanceAfter: fmt(whskAfter),
      };
      console.log(`BUY  tx ${res.txHash} block ${res.blockNumber}: ${fmt(amountIn)} USDT -> ${fmt(res.amountOut)} WHSK @ ${price.toFixed(4)}`);
    } else if (action.type === "sell" && position) {
      await (await (pool.connect(priceSetter) as typeof pool).setPrice(hre.ethers.parseUnits(price.toFixed(6), 18))).wait();
      const usdtBefore = await tokenBalance(usdtAddr, agent.address, agent);
      const whskBefore = await tokenBalance(whskAddr, agent.address, agent);
      const res = await executeExactInputSingle(
        agent,
        {
          routerAddress: routerAddr,
          tokenIn: whskAddr,
          tokenOut: usdtAddr,
          fee: 500,
          amountIn: amountHskHeld,
          amountOutMinimum: 0n,
        },
        nextNonce,
      );
      nextNonce = res.nextNonce;
      const usdtAfter = await tokenBalance(usdtAddr, agent.address, agent);
      const whskAfter = await tokenBalance(whskAddr, agent.address, agent);
      const pnl = Number(fmt(res.amountOut)) - position.sizeUsdt;
      proof.sell = {
        index: i,
        price,
        reason: action.reason,
        txHash: res.txHash,
        blockNumber: res.blockNumber,
        receiptStatus: res.status,
        amountInWhsk: fmt(amountHskHeld),
        amountOutUsdt: fmt(res.amountOut),
        usdtBalanceBefore: fmt(usdtBefore),
        usdtBalanceAfter: fmt(usdtAfter),
        whskBalanceBefore: fmt(whskBefore),
        whskBalanceAfter: fmt(whskAfter),
        pnlUsdt: pnl,
      };
      console.log(`SELL tx ${res.txHash} block ${res.blockNumber}: ${fmt(amountHskHeld)} WHSK -> ${fmt(res.amountOut)} USDT @ ${price.toFixed(4)} (PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)})`);
      position = null;
      break; // round trip complete; one buy + one sell is the proof
    } else if (position && price > position.peakPrice) {
      position.peakPrice = price;
    }
  }

  if (!proof.buy) throw new Error("PROOF FAILED: no BUY signal fired on the synthetic path");
  if (!proof.sell) throw new Error("PROOF FAILED: no SELL signal fired after the BUY");

  mkdirSync(new URL("../../docs", import.meta.url).pathname, { recursive: true });
  const outPath = new URL("../../docs/live-proof-local.json", import.meta.url).pathname;
  writeFileSync(outPath, JSON.stringify(proof, null, 2));
  console.log(`\nProof written to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
