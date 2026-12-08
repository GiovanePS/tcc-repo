import { execFileSync } from "node:child_process";
import path from "node:path";
import { ETH_USERS, EthUser, FabricUser, ROOT, sleep, tokenIdOf, waitFor } from "./clients.js";

/**
 * Teste de falha da ponte.
 *  A) ponte fora do ar enquanto ocorrem bloqueios e pedidos de devolução;
 *  B) queda abrupta (SIGKILL) com um lote de travessias em andamento.
 * Em ambos, após reiniciar, toda travessia deve concluir sem duplicidade:
 * cada ativo LOCKED tem exatamente um token com o destinatário, e cada ativo
 * devolvido está ACTIVE e sem token.
 */
const bridge = (cmd: string) =>
  execFileSync(path.join(ROOT, "bridge/bridge.sh"), [cmd], { encoding: "utf8" }).trim();

const fabric = await FabricUser.connect();
const alice = new EthUser(ETH_USERS.user1);
const run = Date.now();
const N = Number(process.env.N ?? 8);

async function lockMany(prefix: string, n: number): Promise<string[]> {
  const ids = Array.from({ length: n }, (_, i) => `${prefix}-${run}-${i}`);
  await Promise.all(ids.map((id) => fabric.createAsset(id, "teste de falha")));
  await Promise.all(ids.map((id) => fabric.lockAsset(id, alice.address)));
  return ids;
}

async function expectMinted(ids: string[]) {
  for (const id of ids) {
    await waitFor(async () => (await alice.ownerOf(tokenIdOf(id)))?.toLowerCase() === alice.address.toLowerCase());
  }
}

async function expectReturned(ids: string[]) {
  for (const id of ids) {
    await waitFor(async () => (await fabric.readAsset(id)).status === "ACTIVE");
    if ((await alice.ownerOf(tokenIdOf(id))) !== undefined) throw new Error(`token de ${id} não foi queimado`);
  }
}

try {
  console.log("Cenário A — ponte fora do ar durante os eventos");
  console.log(" ", bridge("stop"));
  const a = await lockMany("fa", N);
  console.log(`  ${N} ativos bloqueados com a ponte parada`);
  console.log(" ", bridge("start"));
  await expectMinted(a);
  console.log(`  ✔ ${N} tokens cunhados após a retomada`);

  console.log("  pedindo devolução com a ponte parada…");
  console.log(" ", bridge("stop"));
  for (const id of a) await alice.requestReturn(tokenIdOf(id));
  console.log(" ", bridge("start"));
  await expectReturned(a);
  console.log(`  ✔ ${N} ativos devolvidos ao dono original após a retomada`);

  console.log("Cenário B — queda abrupta (SIGKILL) no meio do lote");
  const b = await lockMany("fb", N);
  await sleep(Number(process.env.KILL_DELAY_MS ?? 300));
  console.log(" ", bridge("kill"));
  const stats = await fetch("http://127.0.0.1:4000").catch(() => null);
  if (stats) throw new Error("a ponte deveria estar parada");
  let already = 0;
  for (const id of b) if ((await alice.ownerOf(tokenIdOf(id))) !== undefined) already++;
  console.log(`  no instante da queda: ${already}/${N} já cunhados`);
  console.log(" ", bridge("start"));
  await expectMinted(b);
  console.log(`  ✔ ${N} tokens cunhados, nenhum duplicado (mint recusaria tokenId/lockRef repetido)`);

  const res = await fetch("http://127.0.0.1:4000/api/v1/plugins/tcc-bridge/health");
  console.log("  estado da ponte:", (await res.json()).stats);
} finally {
  fabric.close();
}
