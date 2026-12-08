import { readFileSync, writeFileSync } from "node:fs";
import { AbiCoder } from "../node_modules/ethers/lib.esm/index.js";
const art = JSON.parse(readFileSync("../../contracts/artifacts/contracts/BridgedAsset.sol/BridgedAsset.json", "utf8"));
const [admin, bridge] = process.argv.slice(2);
const args = AbiCoder.defaultAbiCoder().encode(["address", "address"], [admin, bridge]).slice(2);
writeFileSync("contracts/BridgedAsset.caliper.json", JSON.stringify({
  name: "BridgedAsset", abi: art.abi.filter((e) => e.type !== "constructor"), bytecode: art.bytecode + args, gas: 5000000,
}));
