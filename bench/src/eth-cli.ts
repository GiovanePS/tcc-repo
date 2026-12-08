import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Contract, JsonRpcProvider, Wallet, id as keccakUtf8 } from "ethers";

/**
 * Lado Ethereum da demonstração, chamado por network/ethereum/eth.sh.
 *   eth.sh ownerOf <ativo>               dono do token do ativo
 *   eth.sh <user1|user2> requestReturn <ativo>   devolve o token ao contrato (pede a volta)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const env = Object.fromEntries(
  readFileSync(path.join(ROOT, "network/ethereum/accounts.env"), "utf8")
    .split("\n")
    .filter((l) => /^\w+=/.test(l))
    .map((l) => l.split("=", 2)),
);
const deployment = JSON.parse(readFileSync(path.join(ROOT, "contracts/deployments/gethdev.json"), "utf8"));
const provider = new JsonRpcProvider(process.env.ETH_RPC_URL ?? "http://127.0.0.1:8545");
const tokenIdOf = (assetId: string) => BigInt(keccakUtf8(assetId));

const [a, b, c] = process.argv.slice(2);

if (a === "ownerOf" && b) {
  const contract = new Contract(deployment.address, deployment.abi, provider);
  try {
    console.log(await contract.ownerOf(tokenIdOf(b)));
  } catch {
    console.log(`token de ${b} não existe (queimado ou nunca cunhado)`);
  }
} else if ((a === "user1" || a === "user2") && b === "requestReturn" && c) {
  const wallet = new Wallet(env[`${a.toUpperCase()}_KEY`], provider);
  const contract = new Contract(deployment.address, deployment.abi, wallet);
  const tx = await contract.requestReturn(tokenIdOf(c), { gasLimit: 150_000 });
  const receipt = await tx.wait();
  console.log(`requestReturn confirmado no bloco ${receipt.blockNumber} (tx ${receipt.hash.slice(0, 12)}…, gas ${receipt.gasUsed})`);
} else {
  console.error("uso: eth.sh ownerOf <ativo> | eth.sh <user1|user2> requestReturn <ativo>");
  process.exit(1);
}
