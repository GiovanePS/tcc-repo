import { createPrivateKey } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as grpc from "@grpc/grpc-js";
import { connect, Contract as FabricContract, Gateway, hash, Network, signers } from "@hyperledger/fabric-gateway";
import { Contract as EthContract, JsonRpcProvider, NonceManager, Wallet, id as keccakUtf8 } from "ethers";

/**
 * Clientes que representam os USUÁRIOS da ponte (não a ponte):
 * o dono do ativo no Fabric (User1@org1) e o dono do NFT no Ethereum.
 */

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ORG1 = path.join(ROOT, "network/fabric/fabric-samples/test-network/organizations/peerOrganizations/org1.example.com");

// Contas de teste da rede local (network/ethereum/accounts.env).
export const ETH_USERS = {
  user1: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  user2: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
};

export const tokenIdOf = (assetId: string) => BigInt(keccakUtf8(assetId));
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface FabricAsset {
  id: string;
  status: "ACTIVE" | "LOCKED";
  ethRecipient: string;
  lockTxId: string;
  dataHash: string;
}

export class FabricUser {
  private constructor(
    private readonly grpcClient: grpc.Client,
    private readonly gateway: Gateway,
    private readonly network: Network,
    readonly contract: FabricContract,
  ) {}

  static async connect(channel = "tccchannel", chaincode = "asset"): Promise<FabricUser> {
    const tlsCert = readFileSync(path.join(ORG1, "peers/peer0.org1.example.com/tls/ca.crt"));
    const grpcClient = new grpc.Client("localhost:7051", grpc.credentials.createSsl(tlsCert), {
      "grpc.ssl_target_name_override": "peer0.org1.example.com",
    });
    const msp = path.join(ORG1, "users/User1@org1.example.com/msp");
    const keyDir = path.join(msp, "keystore");
    const gateway = connect({
      client: grpcClient,
      identity: { mspId: "Org1MSP", credentials: readFileSync(path.join(msp, "signcerts/cert.pem")) },
      signer: signers.newPrivateKeySigner(createPrivateKey(readFileSync(path.join(keyDir, readdirSync(keyDir)[0])))),
      hash: hash.sha256,
      evaluateOptions: () => ({ deadline: Date.now() + 5_000 }),
      submitOptions: () => ({ deadline: Date.now() + 15_000 }),
      commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
    });
    const network = gateway.getNetwork(channel);
    return new FabricUser(grpcClient, gateway, network, network.getContract(chaincode));
  }

  async createAsset(id: string, description: string): Promise<void> {
    await this.contract.submitTransaction("CreateAsset", id, description);
  }

  /** Bloqueia o ativo; retorna o txId (lockRef) e o instante do commit. */
  async lockAsset(id: string, ethRecipient: string): Promise<{ txId: string; committedAt: number }> {
    const submitted = await this.contract.submitAsync("LockAsset", { arguments: [id, ethRecipient] });
    const status = await submitted.getStatus();
    if (!status.successful) throw new Error(`LockAsset ${id} inválida: código ${status.code}`);
    return { txId: submitted.getTransactionId(), committedAt: Date.now() };
  }

  async readAsset(id: string): Promise<FabricAsset> {
    const raw = await this.contract.evaluateTransaction("ReadAsset", id);
    return JSON.parse(Buffer.from(raw).toString("utf8")) as FabricAsset;
  }

  /** Eventos do chaincode a partir do bloco atual (ex.: AssetUnlocked). */
  chaincodeEvents() {
    return this.network.getChaincodeEvents(this.contract.getChaincodeName());
  }

  close(): void {
    this.gateway.close();
    this.grpcClient.close();
  }
}

export class EthUser {
  readonly contract: EthContract;
  readonly address: string;
  private readonly signer: NonceManager;

  constructor(privateKey: string, rpcUrl = process.env.ETH_RPC_URL ?? "http://127.0.0.1:8545") {
    const deployment = JSON.parse(readFileSync(path.join(ROOT, "contracts/deployments/gethdev.json"), "utf8"));
    const provider = new JsonRpcProvider(rpcUrl, undefined, { pollingInterval: 250 });
    const wallet = new Wallet(privateKey, provider);
    this.address = wallet.address;
    this.signer = new NonceManager(wallet);
    this.contract = new EthContract(deployment.address, deployment.abi, this.signer);
  }

  async ownerOf(tokenId: bigint): Promise<string | undefined> {
    try {
      return (await this.contract.ownerOf(tokenId)) as string;
    } catch {
      return undefined;
    }
  }

  /** Solicita a devolução; retorna o hash e o instante da confirmação. */
  async requestReturn(tokenId: bigint): Promise<{ txHash: string; gasUsed: bigint; confirmedAt: number }> {
    // Limite fixo: a estimativa automática varia com o saldo do escrow (SSTORE zero→não-zero
    // custa ~17k a mais) e pode ficar curta quando a ponte queima outros tokens nesse meio-tempo.
    const tx = await this.contract.requestReturn(tokenId, { gasLimit: 150_000 });
    const receipt = await tx.wait();
    return { txHash: receipt.hash, gasUsed: receipt.gasUsed, confirmedAt: Date.now() };
  }
}

/** Aguarda até que cond() seja verdadeira, consultando a cada intervalo. */
export async function waitFor(cond: () => Promise<boolean>, timeoutMs = 120_000, intervalMs = 100): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cond()) return Date.now();
    await sleep(intervalMs);
  }
  throw new Error("tempo esgotado aguardando condição");
}
