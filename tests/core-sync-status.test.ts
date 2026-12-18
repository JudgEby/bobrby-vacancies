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
