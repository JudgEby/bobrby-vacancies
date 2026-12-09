import type Database from "better-sqlite3";

/** The life of one crawl, as `sync_runs` records it. */
export type SyncRunStatus = "running" | "ok" | "partial" | "failed";

export interface SyncRun {
  id: number;
  pid: number | null;
  startedAt: string;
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

/** A run is stale when its process is gone and the row is older than this. */
export const STALE_LOCK_MINUTES = 30;

/** Another crawl holds the lock and its process is still alive. */
export class SyncLockedError extends Error {
  constructor(public readonly currentRunId: number) {
    super(`a sync run (${currentRunId}) is already in progress`);
    this.name = "SyncLockedError";
  }
}

/** Is a process with that pid running? Signal 0 only checks, it never kills. */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

interface SyncRunDbRow {
  id: number;
  pid: number | null;
  started_at: string;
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
  id, pid, started_at, finished_at, status, pages_total, pages_done, found,
  inserted, updated, archived, ocr_done, ocr_total, error
`;

function toSyncRun(row: SyncRunDbRow): SyncRun {
  return {
    id: row.id,
    pid: row.pid,
    startedAt: row.started_at,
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
 * Takes the run lock and opens a new run. Refuses while a live run owns the
 * lock; a run whose process died more than `STALE_LOCK_MINUTES` ago is marked
 * `failed` and replaced, so a crashed crawl never blocks the app forever.
 */
export function startSyncRun(
  db: Database.Database,
  pid: number | null,
  now: Date = new Date(),
  isAlive: (pid: number) => boolean = isProcessAlive,
): SyncRun {
  const nowIso = now.toISOString();

  const run = db.transaction((): SyncRun => {
    const current = getCurrentSyncRun(db);
    if (current !== null) {
      const ownerAlive = current.pid !== null && isAlive(current.pid);
      const ageMinutes = (now.getTime() - Date.parse(current.startedAt)) / 60000;
      if (ownerAlive || ageMinutes < STALE_LOCK_MINUTES) throw new SyncLockedError(current.id);

      db.prepare(
        "UPDATE sync_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?",
      ).run(nowIso, `stale lock taken over (pid ${current.pid ?? "unknown"})`, current.id);
    }

    const info = db
      .prepare("INSERT INTO sync_runs (pid, started_at, status) VALUES (?, ?, 'running')")
      .run(pid, nowIso);
    const created = db
      .prepare(`SELECT ${RUN_COLUMNS} FROM sync_runs WHERE id = ?`)
      .get(Number(info.lastInsertRowid)) as SyncRunDbRow;
    return toSyncRun(created);
  });

  return run();
}

/** Writes progress counters of a running crawl. */
export function updateSyncRun(db: Database.Database, id: number, patch: SyncRunPatch): void {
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
  if (entries.length === 0) return;

  const assignments = entries.map(([key]) => `${columns[key as keyof SyncRunPatch]} = ?`);
  const values = entries.map(([, value]) => value as number | string | null);
  db.prepare(`UPDATE sync_runs SET ${assignments.join(", ")} WHERE id = ?`).run(...values, id);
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
