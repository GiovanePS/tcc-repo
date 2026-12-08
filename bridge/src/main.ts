import { randomUUID as uuid } from "node:crypto";
import { ApiServer, AuthorizationProtocol, ConfigService } from "@hyperledger/cactus-cmd-api-server";
import { PluginRegistry } from "@hyperledger/cactus-core";
import { PluginKeychainMemory } from "@hyperledger/cactus-plugin-keychain-memory";
import { loadConfig } from "./config.js";
import { BridgeDb } from "./db.js";
import { ETH_KEY_ENTRY, EthSide } from "./eth-side.js";
import { FABRIC_IDENTITY_KEY, FabricSide } from "./fabric-side.js";
import { PluginTccBridgeBlp } from "./plugin-blp.js";

/**
 * Nó de integração: um único servidor de API do Hyperledger Cacti hospedando
 * keychain, conector Fabric, conector Ethereum e o BLP da ponte.
 */
async function main() {
  const cfg = loadConfig();
  const db = new BridgeDb(cfg.dbPath);

  const keychainId = uuid();
  const keychain = new PluginKeychainMemory({ instanceId: uuid(), keychainId, logLevel: cfg.logLevel });
  await keychain.set(FABRIC_IDENTITY_KEY, cfg.fabric.identityJson);
  await keychain.set(ETH_KEY_ENTRY, cfg.eth.bridgeKey);

  const pluginRegistry = new PluginRegistry({ plugins: [keychain] });
  const fabric = new FabricSide(cfg, pluginRegistry, keychainId);
  const eth = new EthSide(cfg, pluginRegistry, keychainId);
  const blp = new PluginTccBridgeBlp({ instanceId: uuid(), cfg, db, fabric, eth });
  pluginRegistry.add(fabric.connector);
  pluginRegistry.add(eth.connector);
  pluginRegistry.add(blp);

  const configService = new ConfigService();
  const opts = await configService.newExampleConfig();
  opts.configFile = "";
  opts.logLevel = cfg.logLevel;
  opts.authorizationProtocol = AuthorizationProtocol.NONE;
  opts.authorizationConfigJson = {} as never;
  opts.apiCorsDomainCsv = "*";
  opts.apiHost = "127.0.0.1";
  opts.apiPort = cfg.apiPort;
  opts.apiTlsEnabled = false;
  opts.cockpitEnabled = false;
  opts.cockpitPort = 0;
  opts.grpcPort = 0;
  opts.crpcPort = 0;
  opts.grpcMtlsEnabled = false;
  opts.plugins = [];
  const config = await configService.newExampleConfigConvict(opts);

  const apiServer = new ApiServer({ config: config.getProperties(), pluginRegistry, enableShutdownHook: false });
  const { addressInfoApi } = await apiServer.start();
  const apiUrl = `http://${addressInfoApi.address}:${addressInfoApi.port}`;
  console.log(`Servidor de API do Cacti em ${apiUrl}`);

  await blp.start(apiUrl);

  const stop = async () => {
    console.log("Encerrando a ponte...");
    await blp.shutdown();
    await apiServer.shutdown();
    db.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
