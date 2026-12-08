import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Contract, WebSocketProvider } from "ethers";
import { ETH_USERS, EthUser, FabricUser, ROOT, sleep, tokenIdOf } from "./clients.js";

/**
 * Gerador de carga ponta-a-ponta da ponte (o que o Caliper não cobre).
 *
 * Para cada taxa R (TPS), envia N travessias em taxa fixa:
 *   ida:   LockAsset no Fabric → observa Minted no Ethereum
 *   volta: requestReturn no Ethereum → observa AssetUnlocked no Fabric
 * Latência ponta-a-ponta = observação no destino − envio na origem, medida
 * pelo cliente; a decomposição por etapa vem da tabela `transfers` da ponte.
 *
 * Uso: tsx src/load.ts <taxas separadas por vírgula> <N> [rótulo]
 *   ex.: tsx src/load.ts 1,5,10 100 period2s
 */
const rates = (process.argv[2] ?? "1,5").split(",").map(Number);
const N = Number(process.argv[3] ?? 50);
const label = process.argv[4] ?? "run";
const BRIDGE_API = "http://127.0.0.1:4000/api/v1/plugins/tcc-bridge";
const outDir = path.join(ROOT, "bench/results/raw");
mkdirSync(outDir, { recursive: true });

interface Sample {
  direction: "ida" | "volta";
  rate: number;
  assetId: string;
  lockRef: string;
  tSubmit: number;
  tSourceCommitted?: number;
  tObserved?: number;
  sourceGas?: number;
  error?: string;
}

const deployment = JSON.parse(readFileSync(path.join(ROOT, "contracts/deployments/gethdev.json"), "utf8"));
const wsProvider = new WebSocketProvider(process.env.ETH_WS_URL ?? "ws://127.0.0.1:8546");
const watcher = new Contract(deployment.address, deployment.abi, wsProvider);
const fabric = await FabricUser.connect();
const alice = new EthUser(ETH_USERS.user1);

// Observadores de destino: Minted (Ethereum) e AssetUnlocked (Fabric), chaveados por lockRef.
const mintedAt = new Map<string, number>();
const unlockedAt = new Map<string, number>();
watcher.on("Minted", (_tokenId, _assetId, _to, lockRef: string) => {
  mintedAt.set(lockRef.replace(/^0x/, ""), Date.now());
});
const unlockEvents = await fabric.chaincodeEvents();
(async () => {
  for await (const ev of unlockEvents) {
    if (ev.eventName === "AssetUnlocked") {
      const payload = JSON.parse(Buffer.from(ev.payload).toString("utf8"));
      unlockedAt.set(payload.lockRef, Date.now());
    }
  }
})().catch(() => undefined);

async function waitAll(samples: Sample[], seen: Map<string, number>, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let pending = 0;
    for (const s of samples) {
      if (s.tObserved === undefined && !s.error) {
        const t = seen.get(s.lockRef);
        if (t !== undefined) s.tObserved = t;
        else pending++;
      }
    }
    if (pending === 0) return;
    await sleep(200);
  }
  for (const s of samples) if (s.tObserved === undefined && !s.error) s.error = "timeout";
}

/** Dispara fn a cada 1/rate s sem esperar a conclusão (taxa fixa, como o Caliper). */
async function fixedRate<T>(items: T[], rate: number, fn: (item: T) => Promise<void>) {
  const start = Date.now();
  const inflight: Promise<void>[] = [];
  for (let i = 0; i < items.length; i++) {
    const due = start + (i * 1000) / rate;
    const wait = due - Date.now();
    if (wait > 0) await sleep(wait);
    inflight.push(fn(items[i]));
  }
  await Promise.all(inflight);
}

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const avg = s.reduce((a, b) => a + b, 0) / (s.length || 1);
  return { n: s.length, avg, p50: q(0.5), p95: q(0.95), max: s[s.length - 1], min: s[0] };
}

const allRows: string[] = [];
const summary: Array<Record<string, unknown>> = [];

try {
  for (const rate of rates) {
    const runId = `${label}-${rate}tps-${Date.now()}`;
    const ids = Array.from({ length: N }, (_, i) => `ld-${runId}-${i}`);
    console.log(`\n== ${rate} TPS, ${N} travessias (${runId})`);

    // Preparação (não medida): cria os ativos em lotes.
    for (let i = 0; i < ids.length; i += 25) {
      await Promise.all(ids.slice(i, i + 25).map((id) => fabric.createAsset(id, "ativo de carga")));
    }

    // Ida: LockAsset em taxa fixa.
    const ida: Sample[] = [];
    await fixedRate(ids, rate, async (id) => {
      const s: Sample = { direction: "ida", rate, assetId: id, lockRef: "", tSubmit: Date.now() };
      ida.push(s);
      try {
        const r = await fabric.lockAsset(id, alice.address);
        s.lockRef = r.txId;
        s.tSourceCommitted = r.committedAt;
      } catch (err) {
        s.error = String(err);
      }
    });
    await waitAll(ida, mintedAt, 180_000);

    // Volta: requestReturn em taxa fixa sobre os tokens cunhados.
    const volta: Sample[] = [];
    const minted = ida.filter((s) => s.tObserved !== undefined);
    await fixedRate(minted, rate, async (m) => {
      const s: Sample = { direction: "volta", rate, assetId: m.assetId, lockRef: m.lockRef, tSubmit: Date.now() };
      volta.push(s);
      try {
        const r = await alice.requestReturn(tokenIdOf(m.assetId));
        s.tSourceCommitted = r.confirmedAt;
        s.sourceGas = Number(r.gasUsed);
      } catch (err) {
        s.error = String(err);
      }
    });
    await waitAll(volta, unlockedAt, 300_000);

    // Junta a decomposição registrada pela ponte.
    const transfers = new Map<string, Record<string, number | string | null>>();
    for (const id of ids) {
      const rows = (await (await fetch(`${BRIDGE_API}/transfers/${id}`)).json()) as Array<Record<string, number | string | null>>;
      for (const t of rows) transfers.set(`${t.direction}:${t.lock_ref}`, t);
    }

    for (const s of [...ida, ...volta]) {
      const t = transfers.get(`${s.direction === "ida" ? "FABRIC_TO_ETH" : "ETH_TO_FABRIC"}:${s.lockRef}`) ?? {};
      allRows.push(
        [
          label, s.direction, rate, s.assetId, s.lockRef, s.tSubmit, s.tSourceCommitted ?? "", s.tObserved ?? "",
          t.t_detected ?? "", t.t_verified ?? "", t.t_burn_sent ?? "", t.t_burn_confirmed ?? "",
          t.t_dest_sent ?? "", t.t_dest_confirmed ?? "", s.sourceGas ?? "", t.gas_used ?? "", t.status ?? "",
          (s.error ?? "").replaceAll(",", ";").slice(0, 120),
        ].join(","),
      );
    }

    for (const [dir, samples] of [["ida", ida], ["volta", volta]] as const) {
      const ok = samples.filter((s) => s.tObserved !== undefined);
      const lat = stats(ok.map((s) => (s.tObserved! - s.tSubmit) / 1000));
      const first = Math.min(...samples.map((s) => s.tSubmit));
      const last = Math.max(...ok.map((s) => s.tObserved!));
      const row = {
        rótulo: label, direção: dir, "taxa (TPS)": rate, enviadas: samples.length, concluídas: ok.length,
        "vazão (TPS)": +(ok.length / ((last - first) / 1000)).toFixed(2),
        "lat. média (s)": +lat.avg.toFixed(2), "p50 (s)": +lat.p50.toFixed(2),
        "p95 (s)": +lat.p95.toFixed(2), "máx (s)": +lat.max.toFixed(2),
      };
      summary.push(row);
      console.table([row]);
    }
  }
} finally {
  const header =
    "label,direction,rate,asset_id,lock_ref,t_submit,t_source_committed,t_observed,t_detected,t_verified," +
    "t_burn_sent,t_burn_confirmed,t_dest_sent,t_dest_confirmed,source_gas,bridge_gas,bridge_status,error";
  const file = path.join(outDir, `load-${label}-${Date.now()}.csv`);
  writeFileSync(file, [header, ...allRows].join("\n") + "\n");
  writeFileSync(file.replace(/\.csv$/, ".summary.json"), JSON.stringify(summary, null, 2));
  console.log(`\nAmostras em ${file}`);
  watcher.removeAllListeners();
  await wsProvider.destroy();
  fabric.close();
  process.exit(0);
}
