import type { SQLiteConnection } from "@capacitor-community/sqlite";

import type { AppDataClient } from "../../app/_data/app-data";
import type { HttpPort } from "../../core/ports/http";
import type { OcrEngine } from "../../core/ports/ocr";
import type { StoragePort } from "../../core/ports/storage";
import { reconcileInterruptedRun } from "../../core/use-cases/reconcile";
import type { RunSyncDeps } from "../../core/use-cases/sync";
import { createCapacitorAppDataClient } from "./client";
import { openCapacitorDatabase } from "./database";
import { createWebCryptoHash } from "./hash";
import { createCapacitorHttp } from "./http";
import { watchAppState as watchNativeAppState } from "./lifecycle";
import { migrateCapacitorDatabase } from "./migrations";
import { createWasmEngine } from "./ocr-engine";
import { createCapacitorRepositories } from "./repositories";
import type { SqlDriver } from "./sql-driver";
import { createCapacitorStorage } from "./storage";
import { createSyncController } from "./sync-controller";

export interface BootedCapacitorClient {
  client: AppDataClient;
  /** Registers a handler called when the app comes back to the foreground. */
  subscribeResume(handler: () => void): () => void;
  close(): Promise<void>;
}

export interface BootDeps {
  /** The native SQLite connection wrapper; tests skip it and call `bootFromDriver`. */
  pluginConnection?: SQLiteConnection;
  storage?: StoragePort;
  http?: HttpPort;
  createEngine?: () => OcrEngine;
  now?: () => Date;
  log?: (line: string) => void;
  sleep?: RunSyncDeps["sleep"];
  watchAppState?: (
    listener: (active: boolean) => void,
  ) => Promise<{ remove(): Promise<void> }>;
}

/**
 * Boots on a ready driver: migrate (with the backup rule), create the
 * repositories, close any run left `running` by a killed app BEFORE the UI can
 * read status, then build the in-process client and the lifecycle listener.
 */
export async function bootFromDriver(
  driver: SqlDriver,
  deps: BootDeps = {},
): Promise<BootedCapacitorClient> {
  const now = deps.now ?? ((): Date => new Date());
  const storage = deps.storage ?? createCapacitorStorage();
  try {
    await migrateCapacitorDatabase(driver, storage, { now: now() });
  } catch (error) {
    try {
      await driver.close();
    } catch {
      // The handle is being discarded with the failure.
    }
    throw error;
  }

  const repos = createCapacitorRepositories(driver);
  await reconcileInterruptedRun(repos, now());

  const controller = createSyncController({
    repos,
    http: deps.http ?? createCapacitorHttp(),
    hash: createWebCryptoHash(),
    createEngine: deps.createEngine ?? (() => createWasmEngine()),
    now: deps.now,
    log: deps.log,
    sleep: deps.sleep,
  });
  const client = createCapacitorAppDataClient({ repos, controller, now: deps.now });

  const handlers = new Set<() => void>();
  const watch = deps.watchAppState ?? ((listener) => watchNativeAppState(listener));
  const subscription = await watch((active) => {
    if (!active) return;
    void (async () => {
      try {
        // A live crawl keeps its row; a row with no crawl behind it is dead.
        if (!controller.isRunning()) await reconcileInterruptedRun(repos, now());
      } catch (error) {
        deps.log?.(`resume reconcile failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      for (const handler of handlers) {
        try {
          handler();
        } catch {
          // A broken listener must not stop the others.
        }
      }
    })();
  });

  return {
    client,
    subscribeResume(handler: () => void): () => void {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    async close(): Promise<void> {
      handlers.clear();
      try {
        await subscription.remove();
      } catch {
        // The listener may already be gone with the WebView.
      }
      await controller.whenIdle();
      await driver.close();
    },
  };
}

/**
 * The Android entry point: opens the plugin's database, then boots on it.
 * Only this module touches the native plugins; the browser build never loads it.
 */
export async function bootCapacitorClient(deps: BootDeps = {}): Promise<BootedCapacitorClient> {
  const { driver } = await openCapacitorDatabase(deps.pluginConnection);
  return bootFromDriver(driver, deps);
}
