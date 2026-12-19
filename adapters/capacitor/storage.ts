import { registerPlugin } from "@capacitor/core";

import type { StoragePort } from "../../core/ports/storage";
import { DATABASE_NAME } from "./database";

/**
 * The native bridge of `BobrbyStoragePlugin.java`: file operations on the SQLite
 * plugin's own databases folder, which the stock Filesystem plugin cannot reach.
 * Every path must lie inside the app's private data directory; the native side
 * rejects anything else.
 */
export interface BobrbyStorageBridge {
  databasePath(options: { name: string }): Promise<{ path: string }>;
  ensureDir(options: { path: string }): Promise<{ path: string }>;
  exists(options: { path: string }): Promise<{ exists: boolean }>;
  restore(options: { from: string; to: string }): Promise<void>;
}

const nativeBridge = registerPlugin<BobrbyStorageBridge>("BobrbyStorage");

/** The Android storage port: where the database sits, backup folders, and putting a backup back. */
export function createCapacitorStorage(
  bridge: BobrbyStorageBridge = nativeBridge,
  databaseName: string = DATABASE_NAME,
): StoragePort {
  return {
    async databasePath() {
      return (await bridge.databasePath({ name: databaseName })).path;
    },
    async ensureDir(path) {
      return (await bridge.ensureDir({ path })).path;
    },
    async exists(path) {
      return (await bridge.exists({ path })).exists;
    },
    async restore(from, to) {
      await bridge.restore({ from, to });
    },
  };
}
