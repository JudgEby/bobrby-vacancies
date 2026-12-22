import { AUTO_SYNC_KEY } from "../domain/settings";
import { holdsLock, isAutoSyncDue, type SyncRun } from "../domain/sync";
import type { Repositories } from "../ports/repositories";

/** Everything the sync panel and its polling route need, read in one place. */
export interface SyncStatus {
  autoSyncEnabled: boolean;
  /** The switch is on and the data is due: the page starts a crawl on load. */
  autoSyncDue: boolean;
  current: SyncRun | null;
  last: SyncRun | null;
  lastCompleted: SyncRun | null;
}

/**
 * The newest successful device sync, but only while the base holds vacancies:
 * two empty devices syncing nothing must not count as a refresh.
 */
async function lastSyncedAtWithData(repos: Repositories): Promise<string | null> {
  if (!(await repos.vacancies.hasAny())) return null;
  const devices = await repos.deviceSync.listDevices();
  let newest: string | null = null;
  for (const device of devices) {
    const at = device.lastSyncAt;
    if (at === null) continue;
    if (newest === null || Date.parse(at) > Date.parse(newest)) newest = at;
  }
  return newest;
}

/**
 * The run rows and the automatic-refresh switch, read through the repositories
 * and judged by the shared pure rule. A run whose heartbeat stopped is dead
 * whatever its row says: showing it as current would freeze the button and the
 * bar for good.
 */
export async function buildSyncStatus(
  repos: Repositories,
  now: Date = new Date(),
): Promise<SyncStatus> {
  const autoSyncEnabled = (await repos.settings.get(AUTO_SYNC_KEY)) !== "0";
  const running = await repos.syncRuns.getCurrent();
  const last = await repos.syncRuns.getLast();
  const lastCompleted = await repos.syncRuns.getLastCompleted();
  return {
    autoSyncEnabled,
    autoSyncDue: isAutoSyncDue(
      {
        enabled: autoSyncEnabled,
        current: running,
        newest: last,
        lastCompleted,
        lastSyncedAt: await lastSyncedAtWithData(repos),
      },
      now,
    ),
    current: running !== null && holdsLock(running, now) ? running : null,
    last,
    lastCompleted,
  };
}
