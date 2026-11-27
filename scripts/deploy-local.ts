/**
 * Deploy the local mocks (MockERC20 + MockPool + MockRouter) to a running
 * chain and print the env the agent's --live-local mode needs.
 *
 *   npx hardhat node                                  # terminal 1 (localhost:8545)
 *   npx hardhat run scripts/deploy-local.ts --network localhost   # terminal 2
 *
 * Then export the printed LOCAL_* vars and run the agent:
 *   LOCAL_RPC_URL=http://127.0.0.1:8545 LOCAL_PRIVATE_KEY=<key> ... npm start -- --live-local
 *
 * The deployer is Hardhat's default account #0. Nothing here touches a
 * live chain: --network localhost only.
 */
import hre from "hardhat";

async function main(): Promise<void> {
  const [deployer] = await hre.ethers.getSigners();
  const ERC20 = await hre.ethers.getContractFactory("MockERC20");
  const usdt = await ERC20.deploy("Mock USDT", "mUSDT", 18, { gasLimit: 5000000 });
  const whsk = await ERC20.deploy("Mock WHSK", "mWHSK", 18, { gasLimit: 5000000 });
  const usdtAddr = await usdt.getAddress();
  const whskAddr = await whsk.getAddress();

  const Pool = await hre.ethers.getContractFactory("MockPool");
  const pool = await Pool.deploy(usdtAddr, whskAddr, hre.ethers.parseUnits("78", 18), { gasLimit: 5000000 });
  const poolAddr = await pool.getAddress();

  const Router = await hre.ethers.getContractFactory("MockRouter");
  const router = await Router.deploy(poolAddr, usdtAddr, whskAddr, { gasLimit: 5000000 });
  const routerAddr = await router.getAddress();

  await (await usdt.mint(routerAddr, hre.ethers.parseUnits("1000000", 18), { gasLimit: 1000000 })).wait();
  await (await whsk.mint(routerAddr, hre.ethers.parseUnits("100000", 18), { gasLimit: 1000000 })).wait();
  await (await usdt.mint(deployer.address, hre.ethers.parseUnits("10000", 18), { gasLimit: 1000000 })).wait();

  console.log(`deployer ${deployer.address}`);
  console.log(`router    ${routerAddr}`);
  console.log(`pool      ${poolAddr}`);
  console.log(`usdt      ${usdtAddr}`);
  console.log(`whsk      ${whskAddr}`);
  console.log("--- export these ---");
  console.log("export LOCAL_RPC_URL=http://127.0.0.1:8545");
  console.log("export LOCAL_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
  console.log(`export LOCAL_ROUTER_ADDRESS=${routerAddr}`);
  console.log(`export LOCAL_POOL_ADDRESS=${poolAddr}`);
  console.log(`export LOCAL_USDT=${usdtAddr}`);
  console.log(`export LOCAL_WHSK=${whskAddr}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
