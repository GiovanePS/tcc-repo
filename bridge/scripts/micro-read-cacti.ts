import { randomUUID as uuid } from "node:crypto";
import { PluginRegistry } from "@hyperledger/cactus-core";
import { PluginKeychainMemory } from "@hyperledger/cactus-plugin-keychain-memory";
import { loadConfig } from "../src/config.js";
import { FABRIC_IDENTITY_KEY, FabricSide } from "../src/fabric-side.js";

// ReadAsset pelo conector Fabric do Cacti (como faz a ponte), sequencial e concorrente.
const [assetId, n = "50"] = process.argv.slice(2);
const N = Number(n);
const cfg = { ...loadConfig(), logLevel: "ERROR" as "INFO" };
const keychainId = uuid();
const kc = new PluginKeychainMemory({ instanceId: uuid(), keychainId, logLevel: "ERROR" });
await kc.set(FABRIC_IDENTITY_KEY, cfg.fabric.identityJson);
const fabric = new FabricSide(cfg, new PluginRegistry({ plugins: [kc] }), keychainId);

await fabric.readAsset(assetId); // aquecimento
let t = performance.now();
for (let i = 0; i < N; i++) await fabric.readAsset(assetId);
const seq = (performance.now() - t) / N;
t = performance.now();
await Promise.all(Array.from({ length: N }, () => fabric.readAsset(assetId)));
const conc = performance.now() - t;
console.log(JSON.stringify({ via: "conector Fabric do Cacti", N, ms_por_leitura_sequencial: +seq.toFixed(1), ms_total_concorrente: +conc.toFixed(0) }));
process.exit(0);
