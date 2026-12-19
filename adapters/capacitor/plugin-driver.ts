import type { SqlDriver, SqlRow, SqlRunResult, SqlValue } from "./sql-driver";

/**
 * The subset of the plugin's `SQLiteDBConnection` the adapter uses. Typed
 * structurally so the plugin's class satisfies it and tests can pass a stub.
 */
export interface PluginConnection {
  query(
    statement: string,
    values?: unknown[],
    isSQL92?: boolean,
  ): Promise<{ values?: unknown[] }>;
  run(
    statement: string,
    values?: unknown[],
    transaction?: boolean,
    returnMode?: string,
    isSQL92?: boolean,
  ): Promise<{
    changes?: { changes?: number; lastId?: number; values?: unknown[] };
  }>;
  execute(statements: string, transaction?: boolean, isSQL92?: boolean): Promise<unknown>;
  beginTransaction(): Promise<unknown>;
  commitTransaction(): Promise<unknown>;
  rollbackTransaction(): Promise<unknown>;
  close(): Promise<void>;
  open(): Promise<void>;
}

/**
 * How a BLOB parameter crosses the bridge: JSON cannot carry bytes, so the
 * plugin accepts `{ type: "Buffer", data: [...] }` and stores the bytes.
 */
function encodeValue(value: SqlValue): unknown {
  if (value instanceof Uint8Array) return { type: "Buffer", data: Array.from(value) };
  if (Array.isArray(value)) return { type: "Buffer", data: value.map(Number) };
  return value;
}

function encodeParams(params: SqlValue[]): unknown[] {
  return params.map(encodeValue);
}

/**
 * Wraps the Capacitor SQLite connection. `run` always passes
 * `transaction: false`: the plugin would otherwise open a transaction of its own
 * and fail with "Already in transaction" inside ours. Transactions are opened
 * and closed only through `begin`/`commit`/`rollback`.
 */
export function createPluginDriver(connection: PluginConnection): SqlDriver {
  return {
    async query(sql: string, params: SqlValue[] = []): Promise<SqlRow[]> {
      const result = await connection.query(sql, encodeParams(params), false);
      return (result.values ?? []) as SqlRow[];
    },
    async run(sql: string, params: SqlValue[] = []): Promise<SqlRunResult> {
      const result = await connection.run(sql, encodeParams(params), false, "no");
      return {
        changes: result.changes?.changes ?? 0,
        lastId: result.changes?.lastId ?? 0,
      };
    },
    async exec(sql: string): Promise<void> {
      await connection.execute(sql, false);
    },
    async begin(): Promise<void> {
      await connection.beginTransaction();
    },
    async commit(): Promise<void> {
      await connection.commitTransaction();
    },
    async rollback(): Promise<void> {
      await connection.rollbackTransaction();
    },
    async close(): Promise<void> {
      await connection.close();
    },
    async open(): Promise<void> {
      await connection.open();
    },
  };
}
