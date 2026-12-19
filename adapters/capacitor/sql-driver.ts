/**
 * The tiny async SQL surface the Capacitor repository adapter and the Android
 * migrations are written against. The real driver wraps the native SQLite
 * plugin; tests wrap better-sqlite3 with the plugin's value rules.
 */
export type SqlValue = string | number | null | Uint8Array | number[];

export type SqlRow = Record<string, unknown>;

export interface SqlRunResult {
  changes: number;
  lastId: number;
}

export interface SqlDriver {
  query(sql: string, params?: SqlValue[]): Promise<SqlRow[]>;
  run(sql: string, params?: SqlValue[]): Promise<SqlRunResult>;
  /** Multi-statement SQL without parameters (schema DDL), outside a transaction. */
  exec(sql: string): Promise<void>;
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  close(): Promise<void>;
  open(): Promise<void>;
}
