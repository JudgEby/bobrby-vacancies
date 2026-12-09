import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { archiveMissing, upsertVacancy } from "../lib/repository";
import {
  STALE_LOCK_MINUTES,
  SyncLockedError,
  finishSyncRun,
  getCurrentSyncRun,
  getLastSyncRun,
  startSyncRun,
  updateSyncRun,
} from "../lib/sync-runs";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const MINUTE = 60 * 1000;

let test: TestDatabase;
let db: Database.Database;

const alive = () => true;
const dead = () => false;

function minutesBefore(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * MINUTE);
}

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
});

afterEach(() => test.close());

function readRun(id: number): { status: string; error: string | null; finished_at: string | null } {
  return db
    .prepare("SELECT status, error, finished_at FROM sync_runs WHERE id = ?")
    .get(id) as { status: string; error: string | null; finished_at: string | null };
}

describe("startSyncRun", () => {
  it("starts a run as running with the given pid", () => {
    const run = startSyncRun(db, 4242, NOW, dead);
    expect(run.status).toBe("running");
    expect(run.pid).toBe(4242);
    expect(run.startedAt).toBe(NOW.toISOString());
    expect(run.finishedAt).toBeNull();
    expect(run.found).toBe(0);
    expect(run.error).toBeNull();
  });

  it("refuses a second run while the first process is alive", () => {
    const first = startSyncRun(db, 4242, NOW, alive);
    expect(() => startSyncRun(db, 4242, NOW, alive)).toThrow(SyncLockedError);
    try {
      startSyncRun(db, 4242, NOW, alive);
    } catch (error) {
      expect((error as SyncLockedError).currentRunId).toBe(first.id);
    }
  });

  it("refuses a second run while a live process holds an old lock", () => {
    startSyncRun(db, 4242, minutesBefore(STALE_LOCK_MINUTES * 4), alive);
    expect(() => startSyncRun(db, 4243, NOW, alive)).toThrow(SyncLockedError);
  });

  it("refuses a second run when the owner process is gone but younger than 30 minutes", () => {
    startSyncRun(db, 4242, minutesBefore(STALE_LOCK_MINUTES - 1), dead);
    expect(() => startSyncRun(db, 4242, NOW, dead)).toThrow(SyncLockedError);
  });

  it("marks a stale run failed and takes the lock", () => {
    const stale = startSyncRun(db, 4242, minutesBefore(STALE_LOCK_MINUTES + 1), dead);
    const fresh = startSyncRun(db, 4243, NOW, dead);
    expect(fresh.id).not.toBe(stale.id);
    const staleRow = readRun(stale.id);
    expect(staleRow.status).toBe("failed");
    expect(staleRow.error).toContain("stale");
    expect(staleRow.finished_at).toBe(NOW.toISOString());
  });

  it("does not treat a finished run as a lock", () => {
    const first = startSyncRun(db, 4242, NOW, alive);
    finishSyncRun(db, first.id, "ok", undefined, NOW);
    const second = startSyncRun(db, 4243, NOW, alive);
    expect(second.id).not.toBe(first.id);
  });
});

describe("updateSyncRun and finishSyncRun", () => {
  it("records counters and the finish time", () => {
    const run = startSyncRun(db, 4242, NOW, dead);
    updateSyncRun(db, run.id, { pagesTotal: 19, pagesDone: 7, found: 350, inserted: 349 });
    finishSyncRun(db, run.id, "partial", { pagesDone: 19, error: "page 8 failed" }, NOW);

    const stored = getLastSyncRun(db);
    expect(stored).not.toBeNull();
    expect(stored?.status).toBe("partial");
    expect(stored?.pagesTotal).toBe(19);
    expect(stored?.pagesDone).toBe(19);
    expect(stored?.found).toBe(350);
    expect(stored?.inserted).toBe(349);
    expect(stored?.error).toBe("page 8 failed");
    expect(stored?.finishedAt).toBe(NOW.toISOString());
  });
});

describe("reading runs", () => {
  it("returns null when no run exists", () => {
    expect(getCurrentSyncRun(db)).toBeNull();
    expect(getLastSyncRun(db)).toBeNull();
  });

  it("returns the running run as current and the newest as last", () => {
    const old = startSyncRun(db, 4242, minutesBefore(120), dead);
    finishSyncRun(db, old.id, "ok", undefined, minutesBefore(100));
    const current = startSyncRun(db, 4243, NOW, dead);

    expect(getCurrentSyncRun(db)?.id).toBe(current.id);
    expect(getLastSyncRun(db)?.id).toBe(current.id);
  });
});

describe("archiveMissing", () => {
  it("archives only vacancies not seen since the run started", () => {
    const oldId = upsertVacancy(db, makeCard({ externalId: "15_1" }), minutesBefore(60)).id;
    const seenId = upsertVacancy(db, makeCard({ externalId: "15_2" }), NOW).id;

    const archived = archiveMissing(db, NOW, NOW);

    expect(archived).toBe(1);
    const removed = db.prepare("SELECT id, removed_at FROM vacancies ORDER BY id").all() as Array<{
      id: number;
      removed_at: string | null;
    }>;
    expect(removed.find((row) => row.id === oldId)?.removed_at).toBe(NOW.toISOString());
    expect(removed.find((row) => row.id === seenId)?.removed_at).toBeNull();
  });

  it("does not touch a vacancy archived by an earlier run", () => {
    const id = upsertVacancy(db, makeCard(), minutesBefore(60)).id;
    archiveMissing(db, NOW, minutesBefore(30));
    const archivedAgain = archiveMissing(db, NOW, NOW);
    expect(archivedAgain).toBe(0);
    const row = db.prepare("SELECT removed_at FROM vacancies WHERE id = ?").get(id) as {
      removed_at: string;
    };
    expect(row.removed_at).toBe(minutesBefore(30).toISOString());
  });
});
