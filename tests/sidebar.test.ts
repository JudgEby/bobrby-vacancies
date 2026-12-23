import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { buildSidebar } from "../core/use-cases/sidebar";
import { setVacancyState, upsertVacancy } from "../lib/repository";
import { setSetting, setTextScalePercent } from "../lib/settings";
import { finishSyncRun, startSyncRun } from "../lib/sync-runs";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let test: TestDatabase;
let db: Database.Database;
let repos: Repositories;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
  repos = createDesktopRepositories(db);
});

afterEach(() => test.close());

describe("buildSidebar", () => {
  it("reports an empty base and the automatic switch on", async () => {
    const state = await buildSidebar(repos, NOW);

    expect(state.total).toBe(0);
    expect(state.textScalePercent).toBe(100);
    expect(state.theme).toBe("light");
    expect(state.sync.autoSyncEnabled).toBe(true);
    expect(state.sync.current).toBeNull();
    expect(state.sync.last).toBeNull();
  });

  it("counts the live list, not the archived or the hidden", async () => {
    upsertVacancy(db, makeCard({ externalId: "15_1" }), NOW);
    const favorite = upsertVacancy(db, makeCard({ externalId: "15_2" }), NOW).id;
    const archived = upsertVacancy(db, makeCard({ externalId: "15_3" }), NOW).id;
    const hidden = upsertVacancy(db, makeCard({ externalId: "15_4" }), NOW).id;

    setVacancyState(db, favorite, { status: "favorite" });
    // The crawl archives a card by stamping `removed_at`; the mark alone does not.
    db.prepare("UPDATE vacancies SET removed_at = ? WHERE id = ?").run(NOW.toISOString(), archived);
    setVacancyState(db, hidden, { status: "hidden" });

    // The favourite is still live; the archived and the hidden are not.
    expect((await buildSidebar(repos, NOW)).total).toBe(2);
  });

  it("carries the saved text size", async () => {
    setTextScalePercent(db, 130);
    expect((await buildSidebar(repos, NOW)).textScalePercent).toBe(130);
  });

  it("carries the saved theme and falls back to light for an unknown one", async () => {
    setSetting(db, "theme", "graphite");
    expect((await buildSidebar(repos, NOW)).theme).toBe("graphite");

    setSetting(db, "theme", "neon");
    expect((await buildSidebar(repos, NOW)).theme).toBe("light");
  });

  it("carries the last finished crawl", async () => {
    const run = startSyncRun(db, 4242, NOW);
    finishSyncRun(db, run.id, "ok", { found: 12, pagesTotal: 1, pagesDone: 1 }, NOW);

    const state = await buildSidebar(repos, new Date(NOW.getTime() + 60_000));

    expect(state.sync.last?.id).toBe(run.id);
    expect(state.sync.lastCompleted?.id).toBe(run.id);
    // A run one minute old is fresh: nothing to refresh on load.
    expect(state.sync.autoSyncDue).toBe(false);
  });
});
