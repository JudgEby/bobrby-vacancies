import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { migrateDatabase, type MigrationOptions } from "./migrations";

/**
 * Where the app keeps its data: the database, the crawl log and anything else
 * that must survive a program update. `BOBRBY_DATA_DIR` exists because the
 * Electron main process points it at `%APPDATA%\BobrbyVacancies` (or at the
 * `data` folder next to a portable exe); in development and tests the folder
 * stays under the working directory.
 */
export function resolveDataDir(env: Partial<NodeJS.ProcessEnv> = process.env): string {
  return env.BOBRBY_DATA_DIR ?? join(process.cwd(), "data");
}

/**
 * Where the database lives. `BOBRBY_DB_PATH` exists so tests and a second
 * database can point somewhere else without touching the real file; it wins
 * over the data folder so a test never has to move the whole folder.
 */
export function resolveDatabasePath(env: Partial<NodeJS.ProcessEnv> = process.env): string {
  return env.BOBRBY_DB_PATH ?? join(resolveDataDir(env), "app.db");
}

/**
 * Opens (and creates if needed) a database file: WAL for concurrent readers,
 * foreign keys so a contact row cannot outlive its vacancy, and the versioned
 * migrations that bring the file up to the schema of this build. A failed
 * migration closes the handle and throws `MigrationError`; a database newer
 * than this build throws `SchemaTooNewError` untouched.
 */
export function openDatabase(
  filePath: string,
  options: MigrationOptions = {},
): Database.Database {
  mkdirSync(dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  // Two processes (the server and the crawl) open the same file: wait for the
  // other writer instead of failing on a busy lock.
  db.pragma("busy_timeout = 5000");
  try {
    migrateDatabase(db, filePath, options);
  } catch (error) {
    try {
      if (db.open) db.close();
    } catch {
      // The handle is being discarded with the failure.
    }
    throw error;
  }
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
