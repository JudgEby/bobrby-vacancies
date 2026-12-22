/** The life of one crawl, as `sync_runs` records it. */
export type SyncRunStatus = "running" | "ok" | "partial" | "failed";

export interface SyncRun {
  id: number;
  pid: number | null;
  startedAt: string;
  /** Last time the crawl reported any progress; the lock is judged by this. */
  heartbeatAt: string;
  finishedAt: string | null;
  status: SyncRunStatus;
  pagesTotal: number | null;
  pagesDone: number;
  found: number;
  inserted: number;
  updated: number;
  archived: number;
  ocrDone: number;
  ocrTotal: number;
  error: string | null;
}

/** Counters a running crawl writes while it works. */
export type SyncRunPatch = Partial<
  Pick<
    SyncRun,
    | "pagesTotal"
    | "pagesDone"
    | "found"
    | "inserted"
    | "updated"
    | "archived"
    | "ocrDone"
    | "ocrTotal"
    | "error"
  >
>;

/** A run that has not reported progress for this long is considered dead. */
export const STALE_LOCK_MINUTES = 30;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** Data older than this makes the list start a crawl by itself. */
export const AUTO_SYNC_INTERVAL_HOURS = 12;

/** After any finished run the automatic crawl waits this long before the next. */
export const AUTO_SYNC_RETRY_MINUTES = 15;

/** A crawl whose heartbeat is younger than this still owns the lock. */
export function holdsLock(run: Pick<SyncRun, "heartbeatAt">, now: Date): boolean {
  return (now.getTime() - Date.parse(run.heartbeatAt)) / MINUTE_MS < STALE_LOCK_MINUTES;
}

/**
 * The mark of a run that was closed because the app went away while it was
 * running. Such a row is `failed` like any other, but it was not a finished
 * attempt, so the automatic rule does not wait `AUTO_SYNC_RETRY_MINUTES` after
 * it. The reason rides in `sync_runs.error` — the schema stays unchanged.
 */
export const INTERRUPTED_PREFIX = "interrupted: ";

/** The error text of a run closed by startup reconciliation. */
export function interruptedError(reason: string): string {
  return `${INTERRUPTED_PREFIX}${reason}`;
}

/** The one interruption note the Android app writes on startup. */
export const INTERRUPTED_ERROR = interruptedError(
  "the app was closed while the crawl was running",
);

/** Whether a run row carries the interruption marker in its error text. */
export function isInterruptedRun(run: Pick<SyncRun, "error">): boolean {
  return run.error !== null && run.error.startsWith(INTERRUPTED_PREFIX);
}

/** The three run rows and the switch the automatic-refresh rule looks at. */
export interface AutoSyncInput {
  enabled: boolean;
  current: Pick<SyncRun, "heartbeatAt"> | null;
  newest: (Pick<SyncRun, "finishedAt"> & { error?: string | null }) | null;
  lastCompleted: Pick<SyncRun, "finishedAt"> | null;
  /** Time of the newest successful device sync that left vacancies in the base; null otherwise. */
  lastSyncedAt: string | null;
}

/**
 * Whether the list should start a crawl on its own right now.
 *
 * Fresh means the newest `ok` or `partial` run: a partial pass still refreshed
 * every page that answered, and treating it as stale would restart the crawl on
 * every page load while one page stays broken. A finished failed run buys a
 * pause, so a site that is down is not asked again every few seconds.
 */
export function isAutoSyncDue(input: AutoSyncInput, now: Date): boolean {
  if (!input.enabled) return false;

  if (input.current !== null && holdsLock(input.current, now)) return false;

  const newest = input.newest;
  // An interruption is not a finished attempt: the next launch retries at once.
  if (
    newest !== null &&
    newest.finishedAt !== null &&
    !isInterruptedRun({ error: newest.error ?? null })
  ) {
    const silent = (now.getTime() - Date.parse(newest.finishedAt)) / MINUTE_MS;
    if (silent < AUTO_SYNC_RETRY_MINUTES) return false;
  }

  const completed = input.lastCompleted?.finishedAt ?? null;
  const newestFresh = freshestTime(completed, input.lastSyncedAt);
  if (newestFresh !== null) {
    const age = (now.getTime() - Date.parse(newestFresh)) / HOUR_MS;
    return age >= AUTO_SYNC_INTERVAL_HOURS;
  }

  return true;
}

function freshestTime(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/** Another crawl holds the lock and reported progress recently. */
export class SyncLockedError extends Error {
  constructor(public readonly currentRunId: number) {
    super(`a sync run (${currentRunId}) is already in progress`);
    this.name = "SyncLockedError";
  }
}
