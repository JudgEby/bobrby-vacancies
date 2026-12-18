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

/** Another crawl holds the lock and reported progress recently. */
export class SyncLockedError extends Error {
  constructor(public readonly currentRunId: number) {
    super(`a sync run (${currentRunId}) is already in progress`);
    this.name = "SyncLockedError";
  }
}
