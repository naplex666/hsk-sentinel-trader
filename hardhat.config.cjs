/** Hardhat config as CommonJS: the repo is an ESM project ("type": "module")
 *  and Hardhat 2.28 loads its config via require(), so a .ts config fails
 *  with HH19. Task scripts and contract tests stay in TypeScript. */
require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");

/** @type import('hardhat/config').HardhatUserConfig */
const config = {
  solidity: "0.8.24",
  networks: {
    hardhat: { chainId: 31337 },
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
    hskTestnet: {
      url: process.env.HSK_TESTNET_RPC ?? "https://testnet.hsk.xyz",
      chainId: 133,
      accounts: process.env.AGENT_PRIVATE_KEY ? [process.env.AGENT_PRIVATE_KEY] : [],
    },
    hskMainnet: {
      url: "https://mainnet.hsk.xyz",
      chainId: 177,
      accounts: process.env.AGENT_PRIVATE_KEY ? [process.env.AGENT_PRIVATE_KEY] : [],
    },
  },
  paths: {
    sources: "./contracts",
    // Unit tests (node:test) live in test/; Hardhat contract tests live here
    // so `hardhat test` never tries to run the node:test files.
    tests: "./test-contracts",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

module.exports = config;
