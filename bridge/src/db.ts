import { DatabaseSync } from "node:sqlite";

export type Direction = "FABRIC_TO_ETH" | "ETH_TO_FABRIC";

/**
 * Estados de uma travessia. As redes são a fonte da verdade: estes estados
 * apenas registram o progresso da ponte e os instantes de cada etapa.
 */
export type TransferStatus =
  | "DETECTED" // evento de origem observado pela ponte
  | "MINT_SENT" // Fabric → Ethereum: mint enviado
  | "BURN_SENT" // Ethereum → Fabric: burn enviado
  | "UNLOCK_SENT" // Ethereum → Fabric: unlock enviado
  | "DONE"
  | "SKIPPED" // evento obsoleto/inválido (estado on-chain não confere)
  | "FAILED";

export interface Transfer {
  id: number;
  direction: Direction;
  asset_id: string;
  lock_ref: string;
  eth_address: string | null;
  status: TransferStatus;
  source_tx: string;
  source_block: number;
  dest_tx: string | null;
  burn_tx: string | null;
  gas_used: number | null;
  error: string | null;
  attempts: number;
  t_source: number | null; // instante da transação de origem (ms)
  t_detected: number | null; // evento recebido pela ponte
  t_verified: number | null; // estado de origem verificado on-chain
  t_burn_sent: number | null;
  t_burn_confirmed: number | null;
  t_dest_sent: number | null; // transação enviada à rede de destino
  t_dest_confirmed: number | null; // transação confirmada na rede de destino
}

export class BridgeDb {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS checkpoints (
        chain TEXT PRIMARY KEY,
        block INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS transfers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        direction TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        lock_ref TEXT NOT NULL,
        eth_address TEXT,
        status TEXT NOT NULL,
        source_tx TEXT NOT NULL,
        source_block INTEGER NOT NULL,
        dest_tx TEXT,
        burn_tx TEXT,
        gas_used INTEGER,
        error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        t_source INTEGER,
        t_detected INTEGER,
        t_verified INTEGER,
        t_burn_sent INTEGER,
        t_burn_confirmed INTEGER,
        t_dest_sent INTEGER,
        t_dest_confirmed INTEGER,
        UNIQUE (direction, lock_ref)
      );
    `);
  }

  getCheckpoint(chain: string): number | undefined {
    const row = this.db.prepare("SELECT block FROM checkpoints WHERE chain = ?").get(chain) as
      | { block: number }
      | undefined;
    return row?.block;
  }

  /**
   * Registra os eventos de um bloco e avança o checkpoint numa única transação:
   * ou o bloco inteiro fica registrado, ou nada é registrado e ele será relido.
   */
  recordBlock(
    chain: string,
    block: number,
    events: Array<Pick<Transfer, "direction" | "asset_id" | "lock_ref" | "eth_address" | "source_tx" | "t_source">>,
  ): void {
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO transfers
        (direction, asset_id, lock_ref, eth_address, status, source_tx, source_block, t_source, t_detected)
      VALUES (?, ?, ?, ?, 'DETECTED', ?, ?, ?, ?)
    `);
    const now = Date.now();
    this.db.exec("BEGIN");
    try {
      for (const e of events) {
        insert.run(e.direction, e.asset_id, e.lock_ref, e.eth_address, e.source_tx, block, e.t_source, now);
      }
      this.db
        .prepare("INSERT INTO checkpoints (chain, block) VALUES (?, ?) ON CONFLICT(chain) DO UPDATE SET block = ?")
        .run(chain, block, block);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  update(id: number, fields: Partial<Omit<Transfer, "id">>): void {
    const keys = Object.keys(fields);
    if (keys.length === 0) return;
    const sets = keys.map((k) => `${k} = ?`).join(", ");
    this.db
      .prepare(`UPDATE transfers SET ${sets} WHERE id = ?`)
      .run(...(Object.values(fields) as Array<string | number | null>), id);
  }

  get(id: number): Transfer {
    return this.db.prepare("SELECT * FROM transfers WHERE id = ?").get(id) as unknown as Transfer;
  }

  findByRef(direction: Direction, lockRef: string): Transfer | undefined {
    return this.db
      .prepare("SELECT * FROM transfers WHERE direction = ? AND lock_ref = ?")
      .get(direction, lockRef) as unknown as Transfer | undefined;
  }

  pending(): Transfer[] {
    return this.db
      .prepare("SELECT * FROM transfers WHERE status NOT IN ('DONE', 'SKIPPED', 'FAILED') ORDER BY id")
      .all() as unknown as Transfer[];
  }

  list(filter: { assetId?: string; limit?: number } = {}): Transfer[] {
    if (filter.assetId) {
      return this.db
        .prepare("SELECT * FROM transfers WHERE asset_id = ? ORDER BY id")
        .all(filter.assetId) as unknown as Transfer[];
    }
    return this.db
      .prepare("SELECT * FROM transfers ORDER BY id DESC LIMIT ?")
      .all(filter.limit ?? 100) as unknown as Transfer[];
  }

  stats(): Record<string, number> {
    const rows = this.db
      .prepare("SELECT direction || ':' || status AS k, COUNT(*) AS n FROM transfers GROUP BY k")
      .all() as Array<{ k: string; n: number }>;
    return Object.fromEntries(rows.map((r) => [r.k, r.n]));
  }

  close(): void {
    this.db.close();
  }
}
