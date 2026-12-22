import type Database from "better-sqlite3";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAutoSyncEnabled } from "../lib/settings";
import { upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";
import {
  AUTO_SYNC_INTERVAL_HOURS,
  AUTO_SYNC_RETRY_MINUTES,
  cancelSync,
  shouldAutoSync,
  startSync,
  stderrLogPath,
} from "../lib/sync-control";
import { finishSyncRun, getCurrentSyncRun, startSyncRun, STALE_LOCK_MINUTES } from "../lib/sync-runs";
import { createTestDatabase, type TestDatabase } from "./helpers/database";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { buildSyncStatus } from "../core/use-cases/sync-status";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

let test: TestDatabase;
let db: Database.Database;
let repos: Repositories;

function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

/** A finished run that started and ended at the given moment. */
function finishedRun(
  status: "ok" | "partial" | "failed",
  endedAgoMs: number,
  error: string | null = null,
): number {
  const run = startSyncRun(db, null, ago(endedAgoMs + MINUTE));
  finishSyncRun(db, run.id, status, { error }, ago(endedAgoMs));
  return run.id;
}

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
  repos = createDesktopRepositories(db);
});

afterEach(() => test.close());

describe("shouldAutoSync", () => {
  it("asks for the first crawl on an empty database", () => {
    expect(shouldAutoSync(db, NOW, true)).toBe(true);
  });

  it("never asks while the switch is off", () => {
    expect(shouldAutoSync(db, NOW, false)).toBe(false);
    finishedRun("ok", 30 * HOUR);
    expect(shouldAutoSync(db, NOW, false)).toBe(false);
  });

  it("stays quiet while a crawl holds the lock", () => {
    startSyncRun(db, null, ago(MINUTE));
    expect(shouldAutoSync(db, NOW, true)).toBe(false);
  });

  it("treats a complete run younger than the interval as fresh", () => {
    finishedRun("ok", 1 * HOUR);
    expect(shouldAutoSync(db, NOW, true)).toBe(false);
  });

  it("treats a partial run as fresh too", () => {
    finishedRun("partial", 1 * HOUR, "page 7 failed");
    expect(shouldAutoSync(db, NOW, true)).toBe(false);
  });

  it("asks again once the last complete run is older than the interval", () => {
    finishedRun("ok", (AUTO_SYNC_INTERVAL_HOURS + 1) * HOUR);
    expect(shouldAutoSync(db, NOW, true)).toBe(true);
  });

  it("waits out the pause after a failure even when the data is old", () => {
    finishedRun("ok", 30 * HOUR);
    finishedRun("failed", (AUTO_SYNC_RETRY_MINUTES - 2) * MINUTE, "page 1: 502");
    expect(shouldAutoSync(db, NOW, true)).toBe(false);
  });

  it("retries a failed crawl after the pause when the data is still old", () => {
    finishedRun("ok", 30 * HOUR);
    finishedRun("failed", (AUTO_SYNC_RETRY_MINUTES + 5) * MINUTE, "page 1: 502");
    expect(shouldAutoSync(db, NOW, true)).toBe(true);
  });

  it("does not retry a failed crawl while a good one is still fresh", () => {
    finishedRun("ok", 30 * MINUTE);
    finishedRun("failed", (AUTO_SYNC_RETRY_MINUTES + 5) * MINUTE, "page 1: 502");
    expect(shouldAutoSync(db, NOW, true)).toBe(false);
  });

  it("ignores a run whose heartbeat went silent", () => {
    startSyncRun(db, null, ago((STALE_LOCK_MINUTES + 10) * MINUTE));
    expect(shouldAutoSync(db, NOW, true)).toBe(true);
  });

  it("treats a successful sync that left vacancies as fresh", () => {
    upsertVacancy(db, makeCard({ externalId: "15_1" }), ago(HOUR));
    db.prepare(
      `INSERT INTO sync_devices (id, name, platform, token_hash, created_at, last_sync_at)
       VALUES ('phone-1', 'Телефон', 'android', 'hash', ?, ?)`,
    ).run(ago(2 * HOUR).toISOString(), ago(2 * HOUR).toISOString());
    expect(shouldAutoSync(db, NOW, true)).toBe(false);
  });
});

describe("startSync", () => {
  it("launches the detached crawl and reports its process number", () => {
    const launch = vi.fn(() => 4242);
    expect(startSync(db, { launch, now: NOW })).toEqual({ started: true, pid: 4242 });
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("refuses while another crawl holds the lock and launches nothing", () => {
    const run = startSyncRun(db, null, ago(MINUTE));
    const launch = vi.fn(() => 4242);
    expect(startSync(db, { launch, now: NOW })).toEqual({
      started: false,
      reason: "locked",
      currentRunId: run.id,
    });
    expect(launch).not.toHaveBeenCalled();
  });

  it("takes over a run whose heartbeat went silent", () => {
    startSyncRun(db, null, ago((STALE_LOCK_MINUTES + 10) * MINUTE));
    const launch = vi.fn(() => 4242);
    expect(startSync(db, { launch, now: NOW })).toEqual({ started: true, pid: 4242 });
  });

  it("reports a launcher that throws instead of pretending the crawl started", () => {
    const launch = vi.fn(() => {
      throw new Error("spawn ENOENT");
    });
    expect(startSync(db, { launch, now: NOW })).toEqual({
      started: false,
      reason: "error",
      error: "spawn ENOENT",
    });
  });
});

describe("stderrLogPath", () => {
  it("writes the crawl log into the data folder it is given", () => {
    expect(stderrLogPath(join(tmpdir(), "bobrby-data"))).toBe(
      join(tmpdir(), "bobrby-data", "sync.stderr.log"),
    );
  });
});

describe("cancelSync", () => {
  it("kills the crawl and closes its run as failed", async () => {
    const killed: number[] = [];
    startSyncRun(db, 4242, ago(MINUTE));

    const result = cancelSync(db, {
      kill: (pid) => {
        killed.push(pid);
        return true;
      },
      now: NOW,
    });

    expect(result).toEqual({ cancelled: true, pid: 4242 });
    expect(killed).toEqual([4242]);
    expect(getCurrentSyncRun(db)).toBeNull();
    expect((await buildSyncStatus(repos, NOW)).last?.status).toBe("failed");
    expect((await buildSyncStatus(repos, NOW)).last?.finishedAt).toBe(NOW.toISOString());
  });

  it("does nothing when no run holds the lock", () => {
    const killed: number[] = [];

    expect(
      cancelSync(db, {
        kill: (pid) => {
          killed.push(pid);
          return true;
        },
        now: NOW,
      }),
    ).toEqual({ cancelled: false, pid: null });
    expect(killed).toEqual([]);
  });

  it("does not touch a run whose heartbeat stopped", () => {
    startSyncRun(db, 4242, ago((STALE_LOCK_MINUTES + 10) * MINUTE));

    expect(cancelSync(db, { kill: () => true, now: NOW }).cancelled).toBe(false);
  });
});

describe("buildSyncStatus", () => {
  it("reports the switch, the running crawl and the last runs", async () => {
    setAutoSyncEnabled(db, false);
    const doneAt = ago(2 * HOUR);
    const done = startSyncRun(db, null, ago(2 * HOUR + MINUTE));
    finishSyncRun(db, done.id, "ok", undefined, doneAt);
    const running = startSyncRun(db, null, ago(MINUTE));

    const status = await buildSyncStatus(repos, NOW);
    expect(status.autoSyncEnabled).toBe(false);
    expect(status.autoSyncDue).toBe(false);
    expect(status.current?.id).toBe(running.id);
    expect(status.last?.id).toBe(running.id);
    expect(status.lastCompleted?.id).toBe(done.id);
    expect(status.lastCompleted?.finishedAt).toBe(doneAt.toISOString());
  });

  it("has nothing to report before the first run", async () => {
    expect(await buildSyncStatus(repos, NOW)).toEqual({
      autoSyncEnabled: true,
      autoSyncDue: true,
      current: null,
      last: null,
      lastCompleted: null,
    });
  });

  it("does not call a dead run current, so the button stays usable", async () => {
    startSyncRun(db, null, ago((STALE_LOCK_MINUTES + 10) * MINUTE));
    const status = await buildSyncStatus(repos, NOW);
    expect(status.current).toBeNull();
    expect(status.autoSyncDue).toBe(true);
  });
});
