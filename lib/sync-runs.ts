import type Database from "better-sqlite3";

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

interface SyncRunDbRow {
  id: number;
  pid: number | null;
  started_at: string;
  heartbeat_at: string;
  finished_at: string | null;
  status: SyncRunStatus;
  pages_total: number | null;
  pages_done: number;
  found: number;
  inserted: number;
  updated: number;
  archived: number;
  ocr_done: number;
  ocr_total: number;
  error: string | null;
}

const RUN_COLUMNS = `
  id, pid, started_at, heartbeat_at, finished_at, status, pages_total, pages_done,
  found, inserted, updated, archived, ocr_done, ocr_total, error
`;

function toSyncRun(row: SyncRunDbRow): SyncRun {
  return {
    id: row.id,
    pid: row.pid,
    startedAt: row.started_at,
    heartbeatAt: row.heartbeat_at,
    finishedAt: row.finished_at,
    status: row.status,
    pagesTotal: row.pages_total,
    pagesDone: row.pages_done,
    found: row.found,
    inserted: row.inserted,
    updated: row.updated,
    archived: row.archived,
    ocrDone: row.ocr_done,
    ocrTotal: row.ocr_total,
    error: row.error,
  };
}

/**
 * Takes the run lock and opens a new run.
 *
 * The lock is judged by the heartbeat, not by the pid: Windows reuses process
 * numbers, so a crashed run whose pid now belongs to another program would look
 * alive forever and block every future sync. A run that reported no progress for
 * `STALE_LOCK_MINUTES` is dead whatever its pid says: it is marked `failed` and
 * replaced.
 */
export function startSyncRun(
  db: Database.Database,
  pid: number | null,
  now: Date = new Date(),
): SyncRun {
  const nowIso = now.toISOString();

  const run = db.transaction((): SyncRun => {
    const current = getCurrentSyncRun(db);
    if (current !== null) {
      const silentMinutes = (now.getTime() - Date.parse(current.heartbeatAt)) / 60000;
      if (silentMinutes < STALE_LOCK_MINUTES) throw new SyncLockedError(current.id);

      db.prepare(
        "UPDATE sync_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?",
      ).run(
        nowIso,
        `stale lock taken over (no progress for ${Math.round(silentMinutes)} minutes, pid ${current.pid ?? "unknown"})`,
        current.id,
      );
    }

    const info = db
      .prepare(
        "INSERT INTO sync_runs (pid, started_at, heartbeat_at, status) VALUES (?, ?, ?, 'running')",
      )
      .run(pid, nowIso, nowIso);
    const created = db
      .prepare(`SELECT ${RUN_COLUMNS} FROM sync_runs WHERE id = ?`)
      .get(Number(info.lastInsertRowid)) as SyncRunDbRow;
    return toSyncRun(created);
  });

  return run();
}

/** Writes progress counters of a running crawl; every write is a heartbeat. */
export function updateSyncRun(
  db: Database.Database,
  id: number,
  patch: SyncRunPatch,
  now: Date = new Date(),
): void {
  const columns: Record<keyof SyncRunPatch, string> = {
    pagesTotal: "pages_total",
    pagesDone: "pages_done",
    found: "found",
    inserted: "inserted",
    updated: "updated",
    archived: "archived",
    ocrDone: "ocr_done",
    ocrTotal: "ocr_total",
    error: "error",
  };

  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  const assignments = entries.map(([key]) => `${columns[key as keyof SyncRunPatch]} = ?`);
  const values = entries.map(([, value]) => value as number | string | null);
  db.prepare(
    `UPDATE sync_runs SET ${[...assignments, "heartbeat_at = ?"].join(", ")} WHERE id = ?`,
  ).run(...values, now.toISOString(), id);
}

/** Closes a run with its final status, its counters and the finish time. */
export function finishSyncRun(
  db: Database.Database,
  id: number,
  status: Exclude<SyncRunStatus, "running">,
  patch: SyncRunPatch | undefined = undefined,
  now: Date = new Date(),
): void {
  const run = db.transaction(() => {
    if (patch !== undefined) updateSyncRun(db, id, patch);
    db.prepare("UPDATE sync_runs SET status = ?, finished_at = ? WHERE id = ?").run(
      status,
      now.toISOString(),
      id,
    );
  });
  run();
}

/** The run holding the lock, or null when no crawl is in progress. */
export function getCurrentSyncRun(db: Database.Database): SyncRun | null {
  const row = db
    .prepare(
      `SELECT ${RUN_COLUMNS} FROM sync_runs WHERE status = 'running'
       ORDER BY started_at DESC, id DESC LIMIT 1`,
    )
    .get() as SyncRunDbRow | undefined;
  return row === undefined ? null : toSyncRun(row);
}

/** The newest run of any status: drives the "last successful sync" checks. */
export function getLastSyncRun(db: Database.Database): SyncRun | null {
  const row = db
    .prepare(`SELECT ${RUN_COLUMNS} FROM sync_runs ORDER BY started_at DESC, id DESC LIMIT 1`)
    .get() as SyncRunDbRow | undefined;
  return row === undefined ? null : toSyncRun(row);
}

/**
 * The newest run that read the site, whether completely (`ok`) or with failed
 * pages (`partial`): the header shows its finish time as «сверено», because a
 * partial pass still refreshed most of the list.
 */
export function getLastCompletedSyncRun(db: Database.Database): SyncRun | null {
  const row = db
    .prepare(
      `SELECT ${RUN_COLUMNS} FROM sync_runs WHERE status IN ('ok', 'partial')
       ORDER BY started_at DESC, id DESC LIMIT 1`,
    )
    .get() as SyncRunDbRow | undefined;
  return row === undefined ? null : toSyncRun(row);
}

