import { Observable } from "rxjs";
import {
  CactiBlockFullResponseV1,
  DefaultEventHandlerStrategy,
  FabricApiClient,
  FabricApiClientOptions,
  FabricContractInvocationType,
  FabricSigningCredential,
  PluginLedgerConnectorFabric,
  WatchBlocksListenerTypeV1,
} from "@hyperledger/cactus-plugin-ledger-connector-fabric";
import { PluginRegistry } from "@hyperledger/cactus-core";
import { randomUUID as uuid } from "node:crypto";
import type { BridgeConfig } from "./config.js";

export const FABRIC_IDENTITY_KEY = "bridge-fabric-identity";

export interface FabricAsset {
  id: string;
  description: string;
  owner: string;
  ownerMSP: string;
  status: "ACTIVE" | "LOCKED";
  ethRecipient: string;
  lockTxId: string;
  dataHash: string;
}

/** Transação de bloqueio observada em um bloco do Fabric. */
export interface FabricLockEvent {
  assetId: string;
  ethRecipient: string;
  lockRef: string; // txId do LockAsset
  timestamp: number;
}

/**
 * Acesso ao Fabric exclusivamente pelo conector do Hyperledger Cacti:
 * leituras e escritas via transact() e observação de blocos via WatchBlocksV1.
 */
export class FabricSide {
  readonly connector: PluginLedgerConnectorFabric;
  private readonly credential: FabricSigningCredential;

  constructor(
    private readonly cfg: BridgeConfig,
    pluginRegistry: PluginRegistry,
    keychainId: string,
  ) {
    this.credential = { keychainId, keychainRef: FABRIC_IDENTITY_KEY };
    this.connector = new PluginLedgerConnectorFabric({
      instanceId: uuid(),
      pluginRegistry,
      peerBinary: cfg.fabric.peerBinary,
      sshConfig: {},
      cliContainerEnv: {},
      connectionProfile: cfg.fabric.connectionProfile,
      discoveryOptions: { enabled: true, asLocalhost: true },
      eventHandlerOptions: {
        strategy: DefaultEventHandlerStrategy.NetworkScopeAnyfortx,
        commitTimeout: 300,
      },
      logLevel: cfg.logLevel,
    });
  }

  async readAsset(assetId: string): Promise<FabricAsset | undefined> {
    try {
      const res = await this.connector.transact({
        signingCredential: this.credential,
        channelName: this.cfg.fabric.channel,
        contractName: this.cfg.fabric.chaincode,
        invocationType: FabricContractInvocationType.Call,
        methodName: "ReadAsset",
        params: [assetId],
      });
      return JSON.parse(res.functionOutput) as FabricAsset;
    } catch (err) {
      if (String(err).includes("não existe")) return undefined;
      throw err;
    }
  }

  /** Desbloqueia o ativo no Fabric; retorna o txId. */
  async unlockAsset(assetId: string, lockRef: string): Promise<string> {
    const res = await this.connector.transact({
      signingCredential: this.credential,
      channelName: this.cfg.fabric.channel,
      contractName: this.cfg.fabric.chaincode,
      invocationType: FabricContractInvocationType.Send,
      methodName: "UnlockAsset",
      params: [assetId, lockRef],
    });
    return res.transactionId;
  }

  /**
   * Observa os blocos do canal a partir de startBlock pelo socket.io do servidor
   * de API do Cacti e extrai as invocações de LockAsset do nosso chaincode.
   * O bloco não informa se a transação foi validada; por isso o BLP sempre
   * confirma o estado on-chain antes de agir.
   */
  watchLocks(apiUrl: string, startBlock: number): Observable<{ block: number; locks: FabricLockEvent[] }> {
    const client = new FabricApiClient(new FabricApiClientOptions({ basePath: apiUrl }));
    const blocks = client.watchBlocksV1({
      channelName: this.cfg.fabric.channel,
      type: WatchBlocksListenerTypeV1.CactiFullBlock,
      startBlock: String(startBlock),
      gatewayOptions: {
        identity: FABRIC_IDENTITY_KEY,
        wallet: { keychain: this.credential },
      },
    }) as Observable<CactiBlockFullResponseV1>;

    return new Observable((subscriber) => {
      const sub = blocks.subscribe({
        next: (res) => {
          const blk = res.cactiFullEvents;
          const locks: FabricLockEvent[] = [];
          for (const tx of blk.cactiTransactionsEvents ?? []) {
            for (const action of tx.actions ?? []) {
              if (action.chaincodeId === this.cfg.fabric.chaincode && action.functionName === "LockAsset") {
                const [assetId, ethRecipient] = action.functionArgs;
                locks.push({ assetId, ethRecipient, lockRef: tx.hash, timestamp: Date.parse(tx.timestamp) });
              }
            }
          }
          subscriber.next({ block: Number(blk.blockNumber), locks });
        },
        error: (err) => subscriber.error(err),
        complete: () => subscriber.complete(),
      });
      return () => {
        sub.unsubscribe();
        client.close();
      };
    });
  }
}
