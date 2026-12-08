import { randomUUID as uuid } from "node:crypto";
import { Interface, id as keccakUtf8 } from "ethers";
import { Observable } from "rxjs";
import {
  EthereumApiClient,
  EthereumApiClientOptions,
  PluginLedgerConnectorEthereum,
  Web3SigningCredentialType,
} from "@hyperledger/cactus-plugin-ledger-connector-ethereum";
import { PluginRegistry } from "@hyperledger/cactus-core";
import type { BridgeConfig } from "./config.js";

export const ETH_KEY_ENTRY = "bridge-eth-key";

/** Pedido de devolução observado no contrato BridgedAsset. */
export interface ReturnRequestedEvent {
  tokenId: bigint;
  assetId: string;
  from: string;
  lockRef: string; // txId do LockAsset no Fabric (sem 0x)
  txHash: string;
  block: number;
}

export interface SentTx {
  txHash: string;
  gasUsed: number;
  success: boolean;
}

/** Converte o txId do Fabric (64 hex) em bytes32 e vice-versa. */
export const toBytes32 = (fabricTxId: string) => "0x" + fabricTxId;
export const fromBytes32 = (b: string) => b.replace(/^0x/, "");
export const tokenIdOf = (assetId: string) => BigInt(keccakUtf8(assetId));

/**
 * Acesso ao Ethereum exclusivamente pelo conector do Hyperledger Cacti.
 * As transações da ponte recebem nonce explícito para poderem ser enviadas
 * em paralelo; a chave privada fica no keychain do Cacti.
 */
export class EthSide {
  readonly connector: PluginLedgerConnectorEthereum;
  readonly iface: Interface;
  private nextNonce: number | undefined;
  private nonceLock: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly cfg: BridgeConfig,
    pluginRegistry: PluginRegistry,
    private readonly keychainId: string,
  ) {
    this.iface = new Interface(cfg.eth.contractAbi as never);
    this.connector = new PluginLedgerConnectorEthereum({
      instanceId: uuid(),
      pluginRegistry,
      rpcApiHttpHost: cfg.eth.connectorTransport === "http" ? cfg.eth.httpUrl : undefined,
      rpcApiWsHost: cfg.eth.wsUrl,
      logLevel: cfg.logLevel,
    });
  }

  private async rpc<T>(methodName: string, params: unknown[] = []): Promise<T> {
    return (await this.connector.invokeRawWeb3EthMethod({ methodName, params })) as T;
  }

  async blockNumber(): Promise<number> {
    return Number(await this.rpc<bigint>("getBlockNumber"));
  }

  private async call(method: string, args: unknown[]) {
    const data = this.iface.encodeFunctionData(method, args);
    const out = await this.rpc<string>("call", [{ to: this.cfg.eth.contractAddress, data }]);
    return this.iface.decodeFunctionResult(method, out);
  }

  /** Dono atual do token, ou undefined se o token não existe. */
  async ownerOf(tokenId: bigint): Promise<string | undefined> {
    try {
      return (await this.call("ownerOf", [tokenId]))[0] as string;
    } catch {
      return undefined;
    }
  }

  async isLockProcessed(lockRef: string): Promise<boolean> {
    return (await this.call("processedLocks", [toBytes32(lockRef)]))[0] as boolean;
  }

  mint(to: string, assetId: string, dataHash: string, lockRef: string): Promise<SentTx> {
    return this.send("mint", [to, assetId, "0x" + dataHash, toBytes32(lockRef)]);
  }

  burn(tokenId: bigint): Promise<SentTx> {
    return this.send("burn", [tokenId]);
  }

  /**
   * Alocação serializada: sem ela, envios simultâneos com o contador vazio
   * consultariam o "pending" ao mesmo tempo e receberiam o mesmo nonce.
   */
  private allocateNonce(): Promise<number> {
    const next = this.nonceLock.then(async () => {
      if (this.nextNonce === undefined) {
        this.nextNonce = Number(
          await this.rpc<bigint>("getTransactionCount", [this.cfg.eth.bridgeAddress, "pending"]),
        );
      }
      return this.nextNonce++;
    });
    this.nonceLock = next.catch(() => undefined);
    return next;
  }

  private async send(method: string, args: unknown[]): Promise<SentTx> {
    const data = this.iface.encodeFunctionData(method, args);
    const nonce = await this.allocateNonce();
    try {
      const res = await this.connector.transact({
        web3SigningCredential: {
          type: Web3SigningCredentialType.CactiKeychainRef,
          ethAccount: this.cfg.eth.bridgeAddress,
          keychainId: this.keychainId,
          keychainEntryKey: ETH_KEY_ENTRY,
        },
        transactionConfig: {
          from: this.cfg.eth.bridgeAddress,
          to: this.cfg.eth.contractAddress,
          data,
          nonce: String(nonce),
          // Limite fixo: evita estimateGas e mantém a sequência de nonces contígua.
          // Com a gorjeta informada, o conector estima maxFeePerGas pela base fee atual.
          gasConfig: { gasLimit: this.cfg.eth.gasLimit, maxPriorityFeePerGas: this.cfg.eth.priorityFee },
        },
      });
      const r = res.transactionReceipt;
      return { txHash: r.transactionHash, gasUsed: Number(r.gasUsed), success: Boolean(r.status) };
    } catch (err) {
      // O nonce pode não ter sido consumido (tx rejeitada antes do envio):
      // ressincroniza para que a lacuna seja preenchida pela próxima transação.
      this.nextNonce = undefined;
      throw err;
    }
  }

  /** Eventos ReturnRequested do contrato no intervalo [from, to]. */
  async returnRequests(fromBlock: number, toBlock: number): Promise<ReturnRequestedEvent[]> {
    const topic = this.iface.getEvent("ReturnRequested")!.topicHash;
    const logs = await this.rpc<Array<{ topics: string[]; data: string; transactionHash: string; blockNumber: bigint }>>(
      "getPastLogs",
      [{ address: this.cfg.eth.contractAddress, fromBlock, toBlock, topics: [topic] }],
    );
    return logs.map((log) => {
      const ev = this.iface.parseLog({ topics: log.topics, data: log.data })!;
      return {
        tokenId: ev.args.tokenId as bigint,
        assetId: ev.args.assetId as string,
        from: ev.args.from as string,
        lockRef: fromBytes32(ev.args.lockRef as string),
        txHash: log.transactionHash,
        block: Number(log.blockNumber),
      };
    });
  }

  /** Números de blocos novos, pelo WatchBlocksV1 do servidor de API do Cacti. */
  watchBlockNumbers(apiUrl: string): Observable<number> {
    const client = new EthereumApiClient(new EthereumApiClientOptions({ basePath: apiUrl }));
    return new Observable((subscriber) => {
      const sub = client.watchBlocksV1().subscribe({
        next: (p) => subscriber.next(Number(p.blockHeader?.number ?? p.blockData?.number)),
        error: (err) => subscriber.error(err),
        complete: () => subscriber.complete(),
      });
      return () => {
        sub.unsubscribe();
        // o EthereumApiClient encerra o socket ao cancelar a inscrição
      };
    });
  }
}
