import { expect } from "chai";
// anyValue lives on the withArgs subpath, not the package root (the root
// only loads the plugin). It is a matcher for "any value" in event args.
import { anyValue } from "@nomicfoundation/hardhat-chai-matchers/withArgs.js";
import hre from "hardhat";

describe("TradeLogger", function () {
  async function deploy() {
    const [owner, stranger] = await hre.ethers.getSigners();
    const Logger = await hre.ethers.getContractFactory("TradeLogger");
    const logger = await Logger.deploy();
    return { logger, owner, stranger };
  }

  it("deploys with the deployer as owner and zero aggregates", async function () {
    const { logger, owner } = await deploy();
    expect(await logger.owner()).to.equal(owner.address);
    expect(await logger.tradeCount()).to.equal(0);
    expect(await logger.totalPnlUsdt6()).to.equal(0);
    expect(await logger.lastEquityUsdt6()).to.equal(0);
  });

  it("owner logs a trade: aggregates update and event is emitted", async function () {
    const { logger, owner } = await deploy();
    const tokenIn = owner.address; // any address works as a token placeholder
    const tokenOut = owner.address;
    await expect(
      logger.logTrade("momentum", tokenIn, tokenOut, 1000n, 1050n, 50_000_000n),
    )
      .to.emit(logger, "TradeLogged")
      .withArgs(0n, "momentum", tokenIn, tokenOut, 1000n, 1050n, 50_000_000n, anyValue);
    expect(await logger.tradeCount()).to.equal(1);
    expect(await logger.totalPnlUsdt6()).to.equal(50_000_000n); // +$50.000000
    // a losing trade subtracts from the aggregate
    await logger.logTrade("momentum", tokenIn, tokenOut, 500n, 480n, -20_000_000n);
    expect(await logger.tradeCount()).to.equal(2);
    expect(await logger.totalPnlUsdt6()).to.equal(30_000_000n); // +$30.000000
  });

  it("non-owner logTrade reverts", async function () {
    const { logger, stranger } = await deploy();
    await expect(
      logger.connect(stranger).logTrade("momentum", stranger.address, stranger.address, 1n, 1n, 0n),
    ).to.be.revertedWith("not owner");
  });

  it("owner checkpoints equity: state + event", async function () {
    const { logger } = await deploy();
    await expect(logger.checkpointEquity(9_500_000_000n))
      .to.emit(logger, "EquityCheckpoint")
      .withArgs(9_500_000_000n, anyValue);
    expect(await logger.lastEquityUsdt6()).to.equal(9_500_000_000n); // $9,500.000000
    expect(await logger.lastCheckpointAt()).to.be.gt(0);
  });

  it("non-owner checkpoint reverts", async function () {
    const { logger, stranger } = await deploy();
    await expect(logger.connect(stranger).checkpointEquity(1n)).to.be.revertedWith("not owner");
  });
});
