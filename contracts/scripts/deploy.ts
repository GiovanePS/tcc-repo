import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { network } from "hardhat";

// Implanta o BridgedAsset concedendo BRIDGE_ROLE à conta da ponte e grava
// endereço + ABI em deployments/<rede>.json, lido pelo nó Cacti.
const { ethers, networkName } = await network.create();
const [admin] = await ethers.getSigners();
const bridge = process.env.BRIDGE_ADDRESS ?? "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

const token = await ethers.deployContract("BridgedAsset", [admin.address, bridge]);
await token.waitForDeployment();
const receipt = await token.deploymentTransaction()!.wait();

const artifact = JSON.parse(
  readFileSync("artifacts/contracts/BridgedAsset.sol/BridgedAsset.json", "utf8"),
);
mkdirSync("deployments", { recursive: true });
writeFileSync(
  `deployments/${networkName}.json`,
  JSON.stringify(
    {
      address: await token.getAddress(),
      blockNumber: receipt!.blockNumber,
      admin: admin.address,
      bridge,
      abi: artifact.abi,
    },
    null,
    2,
  ),
);
console.log(`BridgedAsset implantado em ${await token.getAddress()} (bloco ${receipt!.blockNumber}, rede ${networkName})`);
