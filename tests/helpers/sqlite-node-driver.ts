import Database from "better-sqlite3";

import type {
  SqlDriver,
  SqlRow,
  SqlRunResult,
  SqlValue,
} from "../../adapters/capacitor/sql-driver";

export interface NodeDriver extends SqlDriver {
  /** The live better-sqlite3 handle, for assertions and fixtures. */
  readonly raw: Database.Database;
  readonly file: string;
  dispose(): void;
}

function toBind(value: SqlValue): unknown {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (Array.isArray(value)) return Buffer.from(value);
  return value;
}

function decodeRow(row: Record<string, unknown>): SqlRow {
  const out: SqlRow = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = Buffer.isBuffer(value) ? Array.from(value) : value;
  }
  return out;
}

/** The Capacitor plugin drops better-sqlite3's `code`; keep only the message. */
function asPluginError(error: unknown): Error {
  return new Error(error instanceof Error ? error.message : String(error));
}

/**
 * A test stand-in for the native SQLite connection: the same `SqlDriver`
 * contract over better-sqlite3, with the plugin's value rules — BLOB columns
 * come back as arrays of unsigned bytes and errors carry no `code`.
 */
export function createNodeDriver(file: string): NodeDriver {
  let db = new Database(file);

  const driver: NodeDriver = {
    get raw() {
      return db;
    },
    file,
    async query(sql: string, params: SqlValue[] = []): Promise<SqlRow[]> {
      try {
        const rows = db.prepare(sql).all(...params.map(toBind)) as Record<string, unknown>[];
        return rows.map(decodeRow);
      } catch (error) {
        throw asPluginError(error);
      }
    },
    async run(sql: string, params: SqlValue[] = []): Promise<SqlRunResult> {
      try {
        const info = db.prepare(sql).run(...params.map(toBind));
        return { changes: Number(info.changes), lastId: Number(info.lastInsertRowid) };
      } catch (error) {
        throw asPluginError(error);
      }
    },
    async exec(sql: string): Promise<void> {
      try {
        db.exec(sql);
      } catch (error) {
        throw asPluginError(error);
      }
    },
    async begin(): Promise<void> {
      db.exec("BEGIN IMMEDIATE");
    },
    async commit(): Promise<void> {
      db.exec("COMMIT");
    },
    async rollback(): Promise<void> {
      db.exec("ROLLBACK");
    },
    async close(): Promise<void> {
      if (db.open) db.close();
    },
    async open(): Promise<void> {
      if (!db.open) db = new Database(file);
    },
    dispose(): void {
      if (db.open) db.close();
    },
  };
  return driver;
}
