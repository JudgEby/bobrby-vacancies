import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";

import type { StoragePort } from "../../core/ports/storage";

/** The Android storage port over the local disk: a temp folder stands in for app storage. */
export function createTempStorage(databasePath: string): StoragePort {
  return {
    async databasePath() {
      return databasePath;
    },
    async ensureDir(path) {
      mkdirSync(path, { recursive: true });
      return path;
    },
    async exists(path) {
      return existsSync(path);
    },
    async restore(from, to) {
      rmSync(`${to}-wal`, { force: true });
      rmSync(`${to}-shm`, { force: true });
      copyFileSync(from, to);
    },
  };
}
