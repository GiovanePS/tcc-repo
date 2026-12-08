import { ETH_USERS, EthUser, FabricUser, tokenIdOf, waitFor } from "./clients.js";

/**
 * Teste ponta-a-ponta de uma travessia completa:
 * CreateAsset → LockAsset (Fabric) → mint (ponte) → requestReturn (Ethereum)
 * → burn + UnlockAsset (ponte) → ativo ACTIVE com o dono original.
 */
const assetId = process.argv[2] ?? `e2e-${Date.now()}`;
const fabric = await FabricUser.connect();
const alice = new EthUser(ETH_USERS.user1);
const tokenId = tokenIdOf(assetId);
const ms = (a: number, b: number) => `${((b - a) / 1000).toFixed(2)} s`;

try {
  await fabric.createAsset(assetId, "Certificado corporativo de teste");
  console.log(`[fabric]   ativo ${assetId} criado`);

  const t0 = Date.now();
  const lock = await fabric.lockAsset(assetId, alice.address);
  console.log(`[fabric]   LockAsset confirmado em ${ms(t0, lock.committedAt)} (lockRef ${lock.txId.slice(0, 12)}…)`);

  const minted = await waitFor(async () => (await alice.ownerOf(tokenId))?.toLowerCase() === alice.address.toLowerCase());
  console.log(`[ethereum] token cunhado para ${alice.address} — ida ponta-a-ponta: ${ms(t0, minted)}`);
  console.log(`[ethereum] tokenURI: ${await alice.contract.tokenURI(tokenId)}`);

  const t1 = Date.now();
  const ret = await alice.requestReturn(tokenId);
  console.log(`[ethereum] requestReturn confirmado em ${ms(t1, ret.confirmedAt)} (gas ${ret.gasUsed})`);

  const unlocked = await waitFor(async () => (await fabric.readAsset(assetId)).status === "ACTIVE");
  const asset = await fabric.readAsset(assetId);
  const burned = (await alice.ownerOf(tokenId)) === undefined;
  console.log(`[fabric]   ativo ${asset.status}, token queimado: ${burned} — volta ponta-a-ponta: ${ms(t1, unlocked)}`);

  const res = await fetch(`http://127.0.0.1:4000/api/v1/plugins/tcc-bridge/transfers/${assetId}`);
  console.table(
    ((await res.json()) as Array<Record<string, unknown>>).map((t) => ({
      direção: t.direction,
      status: t.status,
      gas: t.gas_used,
      "detectado→enviado (ms)": Number(t.t_dest_sent) - Number(t.t_detected),
      "enviado→confirmado (ms)": Number(t.t_dest_confirmed) - Number(t.t_dest_sent),
    })),
  );
  if (asset.status !== "ACTIVE" || !burned) process.exitCode = 1;
} finally {
  fabric.close();
}
