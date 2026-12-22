import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { buildSidebar } from "../core/use-cases/sidebar";
import { buildSyncStatus } from "../core/use-cases/sync-status";
import { createTag, setVacancyState, upsertVacancy } from "../lib/repository";
import { setTextScalePercent } from "../lib/settings";
import { finishSyncRun, startSyncRun } from "../lib/sync-runs";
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

describe("core sync status", () => {
  it("reports an empty base with the automatic switch on and due", async () => {
    const status = await buildSyncStatus(repos, NOW);
    expect(status).toEqual({
      autoSyncEnabled: true,
      autoSyncDue: true,
      current: null,
      last: null,
      lastCompleted: null,
    });
  });

  it("shows a just-finished crawl as fresh and not due", async () => {
    const run = startSyncRun(test.db, 4242, NOW);
    finishSyncRun(test.db, run.id, "ok", { found: 3, pagesTotal: 1, pagesDone: 1 }, NOW);
    const status = await buildSyncStatus(repos, new Date(NOW.getTime() + 60_000));
    expect(status.last?.id).toBe(run.id);
    expect(status.lastCompleted?.id).toBe(run.id);
    expect(status.autoSyncDue).toBe(false);
  });

  it("treats a successful sync with vacancies as fresh for twelve hours", async () => {
    upsertVacancy(test.db, makeCard({ externalId: "15_1" }), NOW);
    const syncAt = new Date(NOW.getTime() - 3 * 3_600_000).toISOString();
    await repos.deviceSync.saveDevice({
      id: "phone-1",
      name: "Телефон",
      platform: "android",
      tokenHash: "hash",
      createdAt: syncAt,
      lastSyncAt: syncAt,
    });
    expect((await buildSyncStatus(repos, NOW)).autoSyncDue).toBe(false);
    expect(
      (await buildSyncStatus(repos, new Date(NOW.getTime() + 9 * 3_600_000 - 60_000)))
        .autoSyncDue,
    ).toBe(false);
    expect(
      (await buildSyncStatus(repos, new Date(NOW.getTime() + 9 * 3_600_000))).autoSyncDue,
    ).toBe(true);
  });

  it("ignores the sync time while the base is still empty", async () => {
    const syncAt = new Date(NOW.getTime() - 60_000).toISOString();
    await repos.deviceSync.saveDevice({
      id: "phone-1",
      name: "Телефон",
      platform: "android",
      tokenHash: "hash",
      createdAt: syncAt,
      lastSyncAt: syncAt,
    });
    expect((await buildSyncStatus(repos, NOW)).autoSyncDue).toBe(true);
  });

  it("ignores a paired device that never synced", async () => {
    upsertVacancy(test.db, makeCard({ externalId: "15_1" }), NOW);
    await repos.deviceSync.saveDevice({
      id: "phone-1",
      name: "Телефон",
      platform: "android",
      tokenHash: "hash",
      createdAt: NOW.toISOString(),
      lastSyncAt: null,
    });
    expect((await buildSyncStatus(repos, NOW)).autoSyncDue).toBe(true);
  });
});

describe("core sidebar", () => {
  it("counts the live list and carries the saved text size and tags", async () => {
    upsertVacancy(test.db, makeCard({ externalId: "15_1" }), NOW);
    const hidden = upsertVacancy(test.db, makeCard({ externalId: "15_2" }), NOW).id;
    setVacancyState(test.db, hidden, { status: "hidden" });
    createTag(test.db, "Доставка", "green");
    setTextScalePercent(test.db, 130);

    const state = await buildSidebar(repos, NOW);

    expect(state.total).toBe(1);
    expect(state.textScalePercent).toBe(130);
    expect(state.tags.map((tag) => tag.name)).toEqual(["Доставка"]);
    expect(state.sync.autoSyncEnabled).toBe(true);
  });
});
