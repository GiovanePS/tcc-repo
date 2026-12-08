import { FabricUser } from "./clients.js";

// ReadAsset pelo Fabric Gateway (cliente oficial), sequencial e concorrente — referência.
const [assetId, n = "50"] = process.argv.slice(2);
const N = Number(n);
const f = await FabricUser.connect();
await f.readAsset(assetId); // aquecimento
let t = performance.now();
for (let i = 0; i < N; i++) await f.readAsset(assetId);
const seq = (performance.now() - t) / N;
t = performance.now();
await Promise.all(Array.from({ length: N }, () => f.readAsset(assetId)));
const conc = performance.now() - t;
console.log(JSON.stringify({ via: "Fabric Gateway", N, ms_por_leitura_sequencial: +seq.toFixed(1), ms_total_concorrente: +conc.toFixed(0) }));
f.close();
