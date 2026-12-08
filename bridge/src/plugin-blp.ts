import type { Express, Request, Response } from "express";
import type { Subscription } from "rxjs";
import { Logger, LoggerProvider } from "@hyperledger/cactus-common";
import type { ICactusPlugin, IPluginWebService, IWebServiceEndpoint } from "@hyperledger/cactus-core-api";
import type { BridgeConfig } from "./config.js";
import { BridgeDb, Transfer } from "./db.js";
import { EthSide, tokenIdOf } from "./eth-side.js";
import { FabricSide } from "./fabric-side.js";

const MAX_ATTEMPTS = 10;
const LOG_RANGE = 2000;

/**
 * Business Logic Plugin (BLP) da ponte Fabric ↔ Ethereum.
 *
 * Ida:   LockAsset (Fabric) → verifica estado → mint (Ethereum)
 * Volta: ReturnRequested (Ethereum) → burn (Ethereum) → UnlockAsset (Fabric)
 *
 * Cada etapa confere o estado on-chain antes de agir, de modo que reprocessar
 * um evento (após uma queda, por exemplo) nunca duplica efeitos.
 */
export class PluginTccBridgeBlp implements ICactusPlugin, IPluginWebService {
  private readonly log: Logger;
  private readonly subs: Subscription[] = [];
  private readonly queues = new Map<string, Promise<void>>();
  private readonly retryTimers = new Set<NodeJS.Timeout>();
  private ethCatchUp: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly opts: {
      instanceId: string;
      cfg: BridgeConfig;
      db: BridgeDb;
      fabric: FabricSide;
      eth: EthSide;
    },
  ) {
    this.log = LoggerProvider.getOrCreate({ label: "tcc-bridge-blp", level: opts.cfg.logLevel });
  }

  getInstanceId(): string {
    return this.opts.instanceId;
  }

  getPackageName(): string {
    return "@tcc/plugin-bridge-blp";
  }

  async onPluginInit(): Promise<unknown> {
    return undefined;
  }

  getOpenApiSpec(): unknown {
    return undefined;
  }

  async getOrCreateWebServices(): Promise<IWebServiceEndpoint[]> {
    return [];
  }

  /** API REST somente-leitura para acompanhar as travessias. */
  async registerWebServices(app: Express): Promise<IWebServiceEndpoint[]> {
    const base = "/api/v1/plugins/tcc-bridge";
    app.get(`${base}/health`, (_req: Request, res: Response) => {
      res.json({ ok: true, stats: this.opts.db.stats() });
    });
    app.get(`${base}/transfers`, (req: Request, res: Response) => {
      res.json(this.opts.db.list({ limit: Number(req.query.limit ?? 100) }));
    });
    app.get(`${base}/transfers/:assetId`, (req: Request, res: Response) => {
      res.json(this.opts.db.list({ assetId: req.params.assetId }));
    });
    return [];
  }

  /** Inicia a observação das duas redes e retoma travessias pendentes. */
  async start(apiUrl: string): Promise<void> {
    const { db, fabric, eth, cfg } = this.opts;

    for (const t of db.pending()) {
      this.log.info(`Retomando travessia #${t.id} (${t.direction} ${t.asset_id}, ${t.status})`);
      this.enqueue(t.id);
    }

    const fabricStart = (db.getCheckpoint("fabric") ?? -1) + 1;
    this.log.info(`Observando o Fabric a partir do bloco ${fabricStart}`);
    this.subs.push(
      fabric.watchLocks(apiUrl, fabricStart).subscribe({
        next: ({ block, locks }) => {
          db.recordBlock(
            "fabric",
            block,
            locks.map((l) => ({
              direction: "FABRIC_TO_ETH" as const,
              asset_id: l.assetId,
              lock_ref: l.lockRef,
              eth_address: l.ethRecipient,
              source_tx: l.lockRef,
              t_source: l.timestamp,
            })),
          );
          for (const l of locks) this.enqueueByRef("FABRIC_TO_ETH", l.lockRef);
        },
        error: (err) => this.log.error("Falha na observação do Fabric:", err),
      }),
    );

    this.scheduleEthCatchUp();
    this.subs.push(
      eth.watchBlockNumbers(apiUrl).subscribe({
        next: () => this.scheduleEthCatchUp(),
        error: (err) => this.log.error("Falha na observação do Ethereum:", err),
      }),
    );
    this.log.info(`BLP iniciado; contrato ${cfg.eth.contractAddress}; transporte Ethereum: ${cfg.eth.connectorTransport}`);
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    this.subs.forEach((s) => s.unsubscribe());
    this.retryTimers.forEach((t) => clearTimeout(t));
    await Promise.allSettled([...this.queues.values(), this.ethCatchUp]);
  }

  // ---------------------------------------------------------------------------
  // Observação do Ethereum: varre logs do checkpoint até o bloco atual.
  // ---------------------------------------------------------------------------

  private scheduleEthCatchUp(): void {
    this.ethCatchUp = this.ethCatchUp
      .then(() => this.catchUpEth())
      .catch((err) => this.log.error("Falha ao varrer logs do Ethereum:", err));
  }

  private async catchUpEth(): Promise<void> {
    const { db, eth, cfg } = this.opts;
    const latest = await eth.blockNumber();
    let from = (db.getCheckpoint("eth") ?? cfg.eth.deployBlock - 1) + 1;
    while (from <= latest && !this.stopped) {
      const to = Math.min(from + LOG_RANGE - 1, latest);
      const events = await eth.returnRequests(from, to);
      db.recordBlock(
        "eth",
        to,
        events.map((e) => ({
          direction: "ETH_TO_FABRIC" as const,
          asset_id: e.assetId,
          lock_ref: e.lockRef,
          eth_address: e.from,
          source_tx: e.txHash,
          t_source: null,
        })),
      );
      for (const e of events) this.enqueueByRef("ETH_TO_FABRIC", e.lockRef);
      from = to + 1;
    }
  }

  // ---------------------------------------------------------------------------
  // Processamento: uma fila por ativo garante ordem entre travessias do mesmo ativo.
  // ---------------------------------------------------------------------------

  private enqueueByRef(direction: Transfer["direction"], lockRef: string): void {
    const t = this.opts.db.findByRef(direction, lockRef);
    if (t) this.enqueue(t.id);
  }

  private enqueue(id: number): void {
    if (this.stopped) return;
    const assetId = this.opts.db.get(id).asset_id;
    const prev = this.queues.get(assetId) ?? Promise.resolve();
    const next = prev.then(() => this.process(id));
    this.queues.set(assetId, next);
    next.finally(() => {
      if (this.queues.get(assetId) === next) this.queues.delete(assetId);
    });
  }

  private async process(id: number): Promise<void> {
    const { db } = this.opts;
    const t = db.get(id);
    if (["DONE", "SKIPPED", "FAILED"].includes(t.status)) return;
    try {
      if (t.direction === "FABRIC_TO_ETH") await this.fabricToEth(t);
      else await this.ethToFabric(t);
    } catch (err) {
      const attempts = t.attempts + 1;
      const msg = err instanceof Error ? err.message : String(err);
      if (attempts >= MAX_ATTEMPTS) {
        db.update(id, { status: "FAILED", attempts, error: msg });
        this.log.error(`Travessia #${id} falhou definitivamente: ${msg}`);
        return;
      }
      db.update(id, { attempts, error: msg });
      const delay = Math.min(1000 * 2 ** attempts, 30_000);
      this.log.warn(`Travessia #${id}: erro (tentativa ${attempts}), nova tentativa em ${delay} ms: ${msg}`);
      const timer = setTimeout(() => {
        this.retryTimers.delete(timer);
        this.enqueue(id);
      }, delay);
      this.retryTimers.add(timer);
    }
  }

  private async fabricToEth(t: Transfer): Promise<void> {
    const { db, fabric, eth } = this.opts;

    // 1. Já cunhado? (retomada após uma queda entre o mint e o registro do resultado)
    if (await eth.isLockProcessed(t.lock_ref)) {
      db.update(t.id, { status: "DONE", t_dest_confirmed: t.t_dest_confirmed ?? Date.now() });
      return;
    }

    // 2. O bloqueio é real e vigente? (o bloco não informa a validade da transação)
    const asset = await fabric.readAsset(t.asset_id);
    if (
      !asset ||
      asset.status !== "LOCKED" ||
      asset.lockTxId !== t.lock_ref ||
      asset.ethRecipient.toLowerCase() !== t.eth_address?.toLowerCase()
    ) {
      db.update(t.id, { status: "SKIPPED", error: "bloqueio inexistente, inválido ou já encerrado no Fabric" });
      return;
    }
    db.update(t.id, { t_verified: Date.now() });

    // 3. Cunha a representação no Ethereum.
    db.update(t.id, { status: "MINT_SENT", t_dest_sent: Date.now() });
    const tx = await eth.mint(asset.ethRecipient, asset.id, asset.dataHash, t.lock_ref);
    if (!tx.success) throw new Error(`mint revertido (${tx.txHash})`);
    db.update(t.id, { status: "DONE", dest_tx: tx.txHash, gas_used: tx.gasUsed, t_dest_confirmed: Date.now() });
    this.log.info(`Fabric → Ethereum: ${t.asset_id} cunhado para ${asset.ethRecipient} (${tx.txHash})`);
  }

  private async ethToFabric(t: Transfer): Promise<void> {
    const { db, fabric, eth, cfg } = this.opts;
    const tokenId = tokenIdOf(t.asset_id);
    const escrow = cfg.eth.contractAddress.toLowerCase();

    // 1. Queima o token em custódia (se ainda não foi queimado).
    const owner = (await eth.ownerOf(tokenId))?.toLowerCase();
    if (owner === escrow) {
      db.update(t.id, { status: "BURN_SENT", t_verified: t.t_verified ?? Date.now(), t_burn_sent: Date.now() });
      const tx = await eth.burn(tokenId);
      if (!tx.success) throw new Error(`burn revertido (${tx.txHash})`);
      db.update(t.id, { burn_tx: tx.txHash, gas_used: tx.gasUsed, t_burn_confirmed: Date.now() });
    } else if (owner !== undefined) {
      // O token existe fora da custódia: o pedido é obsoleto (nova travessia em curso).
      db.update(t.id, { status: "SKIPPED", error: "token fora de custódia; pedido de devolução obsoleto" });
      return;
    }

    // 2. Desbloqueia o ativo original no Fabric, amarrado ao lockRef da travessia.
    const asset = await fabric.readAsset(t.asset_id);
    if (!asset || asset.status !== "LOCKED" || asset.lockTxId !== t.lock_ref) {
      const cur = db.get(t.id);
      const ours = cur.status === "UNLOCK_SENT" || cur.burn_tx !== null;
      db.update(t.id, ours ? { status: "DONE" } : { status: "SKIPPED", error: "bloqueio já encerrado no Fabric" });
      return;
    }
    db.update(t.id, { status: "UNLOCK_SENT", t_dest_sent: Date.now() });
    const txId = await fabric.unlockAsset(t.asset_id, t.lock_ref);
    db.update(t.id, { status: "DONE", dest_tx: txId, t_dest_confirmed: Date.now() });
    this.log.info(`Ethereum → Fabric: ${t.asset_id} devolvido ao dono original (${txId})`);
  }
}
