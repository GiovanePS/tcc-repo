import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TEST_NETWORK = path.join(ROOT, "network/fabric/fabric-samples/test-network");
const ORG2 = path.join(TEST_NETWORK, "organizations/peerOrganizations/org2.example.com");

function env(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

function readBridgeFabricIdentity(mspDir: string, mspId: string): string {
  const certificate = readFileSync(path.join(mspDir, "signcerts/cert.pem"), "utf8");
  const keyDir = path.join(mspDir, "keystore");
  const privateKey = readFileSync(path.join(keyDir, readdirSync(keyDir)[0]), "utf8");
  return JSON.stringify({ credentials: { certificate, privateKey }, mspId, type: "X.509" });
}

export function loadConfig() {
  const deployment = JSON.parse(
    readFileSync(env("ETH_DEPLOYMENT", path.join(ROOT, "contracts/deployments/gethdev.json")), "utf8"),
  );
  const fabricMsp = env("FABRIC_BRIDGE_MSP_DIR", path.join(ORG2, "users/bridge@org2.example.com/msp"));
  const fabricMspId = env("FABRIC_BRIDGE_MSP_ID", "Org2MSP");

  return {
    apiPort: Number(env("BRIDGE_API_PORT", "4000")),
    dbPath: env("BRIDGE_DB", path.join(ROOT, "bridge/bridge.sqlite")),
    logLevel: env("BRIDGE_LOG_LEVEL", "INFO") as "INFO",
    fabric: {
      channel: env("FABRIC_CHANNEL", "tccchannel"),
      chaincode: env("FABRIC_CHAINCODE", "asset"),
      connectionProfile: JSON.parse(
        readFileSync(env("FABRIC_CONNECTION_PROFILE", path.join(ORG2, "connection-org2.json")), "utf8"),
      ),
      identityJson: readBridgeFabricIdentity(fabricMsp, fabricMspId),
      peerBinary: path.join(ROOT, "network/fabric/fabric-samples/bin/peer"),
    },
    eth: {
      httpUrl: env("ETH_RPC_URL", "http://127.0.0.1:8545"),
      // "ws": o conector usa só o websocket e o WatchBlocksV1 assina novos blocos;
      // "http": com a URL HTTP, o WatchBlocksV1 do conector faz polling a cada 5 s.
      connectorTransport: env("ETH_CONNECTOR_TRANSPORT", "ws") as "ws" | "http",
      wsUrl: env("ETH_WS_URL", "ws://127.0.0.1:8546"),
      bridgeAddress: env("BRIDGE_ETH_ADDRESS", "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
      // Chave de teste da rede local; em outra rede, fornecer via BRIDGE_ETH_KEY.
      bridgeKey: env("BRIDGE_ETH_KEY", "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"),
      contractAddress: deployment.address as string,
      contractAbi: deployment.abi as unknown[],
      deployBlock: Number(deployment.blockNumber ?? 0),
      gasLimit: env("ETH_GAS_LIMIT", "300000"),
      priorityFee: env("ETH_PRIORITY_FEE_WEI", "1000000000"), // 1 gwei
    },
  };
}

export type BridgeConfig = ReturnType<typeof loadConfig>;
