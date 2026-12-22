import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import {
  INTERRUPTED_ERROR,
  INTERRUPTED_PREFIX,
  interruptedError,
  isAutoSyncDue,
  isInterruptedRun,
} from "../core/domain/sync";
import type { Repositories } from "../core/ports/repositories";
import { reconcileInterruptedRun } from "../core/use-cases/reconcile";
import { buildSyncStatus } from "../core/use-cases/sync-status";
import { upsertVacancy } from "../lib/repository";
import { getCurrentSyncRun } from "../lib/sync-runs";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let test: TestDatabase;
let repos: Repositories;

beforeEach(() => {
  test = createTestDatabase();
  repos = createDesktopRepositories(test.db);
});

afterEach(() => test.close());

describe("interrupted run rule", () => {
  it("builds and recognises the interruption marker", () => {
    expect(interruptedError("x")).toBe("interrupted: x");
    expect(INTERRUPTED_ERROR.startsWith(INTERRUPTED_PREFIX)).toBe(true);
    expect(isInterruptedRun({ error: INTERRUPTED_ERROR })).toBe(true);
    expect(isInterruptedRun({ error: "page 1: 502" })).toBe(false);
    expect(isInterruptedRun({ error: null })).toBe(false);
  });

  it("does not let an interrupted run buy the 15-minute pause", () => {
    const interrupted = {
      finishedAt: new Date(NOW.getTime() - 60_000).toISOString(),
      error: INTERRUPTED_ERROR,
    };
    expect(
      isAutoSyncDue(
        { enabled: true, current: null, newest: interrupted, lastCompleted: null, lastSyncedAt: null },
        NOW,
      ),
    ).toBe(true);
  });

  it("still applies the 12-hour rule when a completed run is fresh", () => {
    const interrupted = { finishedAt: NOW.toISOString(), error: INTERRUPTED_ERROR };
    const completed = { finishedAt: new Date(NOW.getTime() - 3_600_000).toISOString() };
    expect(
      isAutoSyncDue(
        { enabled: true, current: null, newest: interrupted, lastCompleted: completed, lastSyncedAt: null },
        NOW,
      ),
    ).toBe(false);
  });

  it("keeps the pause for an ordinary failed run", () => {
    const failed = {
      finishedAt: new Date(NOW.getTime() - 60_000).toISOString(),
      error: "page 1: 502",
    };
    expect(
      isAutoSyncDue(
        { enabled: true, current: null, newest: failed, lastCompleted: null, lastSyncedAt: null },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("reconcileInterruptedRun", () => {
  it("closes a running row as failed without archiving anything", async () => {
    const older = new Date("2026-12-10T11:00:00.000Z");
    const vacancy = upsertVacancy(test.db, makeCard({ externalId: "15_1" }), older);
    const run = await repos.syncRuns.start(42, NOW);

    const closed = await reconcileInterruptedRun(repos, new Date(NOW.getTime() + 5_000));

    expect(closed).not.toBeNull();
    expect(closed?.id).toBe(run.id);
    expect(closed?.status).toBe("failed");
    expect(closed?.error).toBe(INTERRUPTED_ERROR);
    expect(closed?.finishedAt).toBe(new Date(NOW.getTime() + 5_000).toISOString());
    expect(await repos.syncRuns.getCurrent()).toBeNull();
    expect(getCurrentSyncRun(test.db)).toBeNull();
    const last = await repos.syncRuns.getLast();
    expect(last?.status).toBe("failed");
    expect(last?.error).toBe(INTERRUPTED_ERROR);
    expect(last?.archived).toBe(0);
    expect((await repos.vacancies.get(vacancy.id, NOW))?.removedAt).toBeNull();
    expect(await reconcileInterruptedRun(repos, NOW)).toBeNull();
  });

  it("makes a fresh or crashed base due at once while a completed one stays fresh", async () => {
    const fresh = await buildSyncStatus(repos, NOW);
    expect(fresh.current).toBeNull();
    expect(fresh.autoSyncDue).toBe(true);

    await repos.syncRuns.start(42, NOW);
    await reconcileInterruptedRun(repos, NOW);
    const afterCrash = await buildSyncStatus(repos, new Date(NOW.getTime() + 60_000));
    expect(afterCrash.current).toBeNull();
    expect(afterCrash.last?.status).toBe("failed");
    expect(afterCrash.autoSyncDue).toBe(true);

    const good = await repos.syncRuns.start(null, NOW);
    await repos.syncRuns.finish(good.id, "ok", { found: 1 }, NOW);
    const freshBase = await buildSyncStatus(repos, new Date(NOW.getTime() + 60_000));
    expect(freshBase.autoSyncDue).toBe(false);
    expect(freshBase.lastCompleted?.id).toBe(good.id);
  });

  it("leaves a finished crawl alone", async () => {
    const run = await repos.syncRuns.start(null, NOW);
    await repos.syncRuns.finish(run.id, "ok", { found: 1 }, NOW);
    expect(await reconcileInterruptedRun(repos, NOW)).toBeNull();
    expect((await repos.syncRuns.getLast())?.status).toBe("ok");
  });
});
