import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";

import { openDatabase } from "../../lib/db";

export interface TestDatabase {
  db: Database.Database;
  /** Closes the handle and deletes the temporary directory. */
  close: () => void;
}

/** A throwaway database file, so every test file starts from an empty schema. */
export function createTestDatabase(): TestDatabase {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-repo-"));
  const db = openDatabase(join(dir, "app.db"));
  return {
    db,
    close: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
