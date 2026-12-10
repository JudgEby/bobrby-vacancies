import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { migrateSchema, SCHEMA_SQL } from "./schema";

/**
 * Where the database lives. `BOBRBY_DB_PATH` exists so tests and a second
 * database can point somewhere else without touching the real file.
 */
export function resolveDatabasePath(): string {
  return process.env.BOBRBY_DB_PATH ?? join(process.cwd(), "data", "app.db");
}

/**
 * Opens (and creates if needed) a database file: WAL for concurrent readers,
 * foreign keys so a contact row cannot outlive its vacancy, and the idempotent
 * DDL applied on every open.
 */
export function openDatabase(filePath: string): Database.Database {
  mkdirSync(dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_SQL);
  migrateSchema(db);
  return db;
}

type DatabaseHolder = { __bobrbyDatabase?: Database.Database };

/**
 * One handle per process for the app and the route handlers. It hangs off
 * `globalThis` because Next.js re-evaluates modules on a dev-server reload, and
 * a plain module-level variable would leave the old handle open.
 */
export function getDatabase(): Database.Database {
  const holder = globalThis as unknown as DatabaseHolder;
  holder.__bobrbyDatabase ??= openDatabase(resolveDatabasePath());
  return holder.__bobrbyDatabase;
}

/** Closes the shared handle, if one is open. Used by tests and shutdown. */
export function closeDatabase(): void {
  const holder = globalThis as unknown as DatabaseHolder;
  if (!holder.__bobrbyDatabase) return;
  holder.__bobrbyDatabase.close();
  delete holder.__bobrbyDatabase;
}
