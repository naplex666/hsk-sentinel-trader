/**
 * Deploy TradeLogger to HSK testnet (chain 133) or mainnet (chain 177).
 *
 *   AGENT_PRIVATE_KEY=0x... npx hardhat run scripts/deploy-tradelogger.ts --network hskTestnet
 *   AGENT_PRIVATE_KEY=0x... npx hardhat run scripts/deploy-tradelogger.ts --network hskMainnet
 *
 * Mainnet deploys spend REAL HSK — only run with an explicit decision
 * (winners must deploy on mainnet to claim). This script is NOT run by
 * any automation; it only exists so the deploy is one command when the
 * time comes. The deployer becomes the TradeLogger owner.
 */
/// <reference types="@nomicfoundation/hardhat-ethers" /> // loads the `hre.ethers` augmentation for tsc (must be first)
import hre from "hardhat";

async function main(): Promise<void> {
  const [deployer] = await hre.ethers.getSigners();
  const network = await hre.ethers.provider.getNetwork();
  console.log(`deploying TradeLogger from ${deployer.address} on chain ${network.chainId}`);
  const Logger = await hre.ethers.getContractFactory("TradeLogger");
  const logger = await Logger.deploy();
  await logger.waitForDeployment();
  const address = await logger.getAddress();
  console.log(`TradeLogger deployed at ${address}`);
  console.log(`owner: ${await logger.owner()}`);
  console.log("Verify: set TRADE_LOGGER_ADDRESS in the agent env to log trades on-chain.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
