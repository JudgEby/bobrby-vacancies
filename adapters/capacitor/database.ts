import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from "@capacitor-community/sqlite";

import { CAPACITOR_SCHEMA_VERSION } from "./migrations";
import { createPluginDriver } from "./plugin-driver";
import type { SqlDriver } from "./sql-driver";

/** The plugin appends "SQLite.db" to this name inside the app's private databases folder. */
export const DATABASE_NAME = "bobrby";

let sharedConnection: SQLiteConnection | null = null;

function defaultConnection(): SQLiteConnection {
  // Only one SQLiteConnection may exist per page: the plugin keeps a dictionary
  // of native connections and a second wrapper fails with "Connection proto already exists".
  sharedConnection ??= new SQLiteConnection(CapacitorSQLite);
  return sharedConnection;
}

/**
 * Opens the app's database through the native plugin and sets the pragmas the
 * desktop database uses: WAL, foreign keys and a five-second busy timeout.
 * Migrations are applied separately by `migrateCapacitorDatabase` so a failure
 * can restore the pre-change copy before anything reads the data.
 */
export async function openCapacitorDatabase(
  connection: SQLiteConnection = defaultConnection(),
): Promise<{ driver: SqlDriver; connection: SQLiteDBConnection }> {
  await connection.checkConnectionsConsistency();
  const known = (await connection.isConnection(DATABASE_NAME, false)).result === true;
  const db = known
    ? await connection.retrieveConnection(DATABASE_NAME, false)
    : await connection.createConnection(
        DATABASE_NAME,
        false,
        "no-encryption",
        CAPACITOR_SCHEMA_VERSION,
        false,
      );
  await db.open();
  const driver = createPluginDriver(db);
  // PRAGMAs that return a row (or none) all go through `query`: it works for both shapes.
  await driver.query("PRAGMA journal_mode = WAL");
  await driver.query("PRAGMA foreign_keys = ON");
  await driver.query("PRAGMA busy_timeout = 5000");
  return { driver, connection: db };
}
