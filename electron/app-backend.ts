import type Database from "better-sqlite3";

import { createInProcessAppDataClient } from "../adapters/shared/app-client";
import { AppDataError } from "../app/_data/app-data";
import { holdsLock } from "../core/domain/sync";
import type { Repositories } from "../core/ports/repositories";
import type { DesktopReply } from "../lib/desktop-bridge";
import type { DesktopDeviceSyncController } from "../lib/device-sync-types";
import { cancelSync, startSync, type SyncLauncher } from "../lib/sync-control";
import { getCurrentSyncRun } from "../lib/sync-runs";
import { createDesktopIpcHandler } from "./ipc-backend";

export interface DesktopBackendDeps {
  db: Database.Database;
  repos: Repositories;
  launchSync?: SyncLauncher;
  kill?: (pid: number) => boolean;
  now?: () => Date;
  deviceSync?: DesktopDeviceSyncController;
}

/** Everything the Electron main process needs from the data layer without a server. */
export interface DesktopBackend {
  invoke(method: string, payload: unknown): Promise<DesktopReply>;
  crawlRunning(): boolean;
  cancelCrawl(): void;
}

/**
 * The desktop data layer inside the Electron main process: the shared
 * in-process client over the desktop repositories, with the crawl still
 * started as a detached child and its lock read from SQLite.
 */
export function createDesktopBackend(deps: DesktopBackendDeps): DesktopBackend {
  const now = deps.now ?? ((): Date => new Date());
  const client = createInProcessAppDataClient({
    repos: deps.repos,
    now,
    startSync: async () => {
      const result = startSync(deps.db, {
        now: now(),
        ...(deps.launchSync === undefined ? {} : { launch: deps.launchSync }),
      });
      if (result.started) return { pid: result.pid };
      if (result.reason === "locked") throw new AppDataError(409, "sync already running");
      throw new AppDataError(500, result.error);
    },
  });
  const handler = createDesktopIpcHandler(client, deps.deviceSync);

  return {
    invoke: (method, payload) => handler(method, payload),
    crawlRunning() {
      const current = getCurrentSyncRun(deps.db);
      return current !== null && holdsLock(current, now());
    },
    cancelCrawl() {
      cancelSync(deps.db, {
        now: now(),
        ...(deps.kill === undefined ? {} : { kill: deps.kill }),
      });
    },
  };
}
