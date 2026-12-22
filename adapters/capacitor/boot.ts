import { App } from "@capacitor/app";
import type { SQLiteConnection } from "@capacitor-community/sqlite";

import type { AppDataClient } from "../../app/_data/app-data";
import { holdsLock } from "../../core/domain/sync";
import type { HttpPort } from "../../core/ports/http";
import type { OcrEngine } from "../../core/ports/ocr";
import type { Repositories } from "../../core/ports/repositories";
import type { StoragePort } from "../../core/ports/storage";
import { reconcileInterruptedRun } from "../../core/use-cases/reconcile";
import type { RunSyncDeps } from "../../core/use-cases/sync";
import { createCapacitorAppDataClient } from "./client";
import { createNativeDiscovery } from "./discovery";
import { openCapacitorDatabase } from "./database";
import {
  createDeviceSyncGuestBridge,
  type DeviceSyncGuestBridge,
  type DeviceSyncHttp,
  type DiscoveredComputer,
} from "./device-sync-client";
import { createCapacitorDeviceSyncHttp } from "./device-sync-http";
import { createWebCryptoHash } from "./hash";
import { createCapacitorHttp } from "./http";
import { watchAppState as watchNativeAppState } from "./lifecycle";
import { migrateCapacitorDatabase } from "./migrations";
import { createWasmEngine } from "./ocr-engine";
import { createCapacitorRepositories } from "./repositories";
import type { SqlDriver } from "./sql-driver";
import { createCapacitorStorage } from "./storage";
import { createSyncController } from "./sync-controller";
import { createCapacitorUpdater, type CapacitorUpdater } from "./updater";
import { createNativeUpdaterBridge } from "./updater-native";

export interface BootedCapacitorClient {
  client: AppDataClient;
  /** Registers a handler called when the app comes back to the foreground. */
  subscribeResume(handler: () => void): () => void;
  close(): Promise<void>;
  /** The in-app update bridge when the boot could create one. */
  updater?: CapacitorUpdater;
  /** The phone's device-sync bridge over this booted database. */
  deviceSync: DeviceSyncGuestBridge;
}

export interface UpdaterBootContext {
  repos: Repositories;
  /** Whether a crawl is running in process or holds the sync lock in SQLite. */
  syncRunning: () => Promise<boolean>;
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
  /** Tests inject the device-sync HTTP transport and discovery instead of the native plugins. */
  deviceSyncHttp?: DeviceSyncHttp;
  discover?: () => Promise<DiscoveredComputer[]>;
  /** Builds the in-app updater once the repositories and crawl controller exist. */
  createUpdater?: (
    context: UpdaterBootContext,
  ) =>
    | CapacitorUpdater
    | undefined
    | Promise<CapacitorUpdater | undefined>;
}

/**
 * Boots on a ready driver: migrate (with the backup rule), create the
 * repositories, close any run left `running` by a killed app BEFORE the UI can
 * read status, then build the in-process client, the lifecycle listener and the
 * optional in-app updater.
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
  const deviceSync = createDeviceSyncGuestBridge({
    repositories: repos,
    http: deps.deviceSyncHttp ?? createCapacitorDeviceSyncHttp(),
    discover: deps.discover ?? createNativeDiscovery(),
    now: deps.now,
  });

  const syncRunning = async (): Promise<boolean> => {
    if (controller.isRunning()) return true;
    const current = await repos.syncRuns.getCurrent();
    return current !== null && holdsLock(current, now());
  };

  let updater: CapacitorUpdater | undefined;
  if (deps.createUpdater !== undefined) {
    try {
      updater = await deps.createUpdater({ repos, syncRunning });
    } catch (error) {
      // A broken updater must not stop the tracker from opening.
      deps.log?.(
        `updater setup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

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
        await updater?.close();
      } catch {
        // Closing the updater is best-effort before the WebView goes away.
      }
      try {
        await subscription.remove();
      } catch {
        // The listener may already be gone with the WebView.
      }
      await controller.whenIdle();
      await driver.close();
    },
    ...(updater === undefined ? {} : { updater }),
    deviceSync,
  };
}

/**
 * Debug builds carry a "-dev" version suffix and must never offer or install
 * the production GitHub release APK over themselves.
 */
export function allowsInAppUpdates(version: string): boolean {
  return !version.endsWith("-dev");
}

/**
 * The Android entry point: opens the plugin's database, then boots on it.
 * Only this module touches the native plugins; the browser build never loads it.
 */
export async function bootCapacitorClient(deps: BootDeps = {}): Promise<BootedCapacitorClient> {
  const { driver } = await openCapacitorDatabase(deps.pluginConnection);
  const createUpdater =
    deps.createUpdater ??
    (async ({ syncRunning }: UpdaterBootContext) => {
      const info = await App.getInfo();
      if (!allowsInAppUpdates(info.version)) return undefined;
      return createCapacitorUpdater({
        currentVersion: info.version,
        syncRunning,
        native: createNativeUpdaterBridge(),
      });
    });
  return bootFromDriver(driver, { ...deps, createUpdater });
}
