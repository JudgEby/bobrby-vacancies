import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveTab, TAB_LABEL, TAB_ORDER, tabHref } from "../lib/list-page";
import { buildListPage } from "../core/use-cases/list-page";
import type { Repositories } from "../core/ports/repositories";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import {
  createTag,
  hideEmployer,
  listVacancies,
  setVacancyState,
  setVacancyTag,
  upsertVacancy,
} from "../lib/repository";
import { setAutoSyncEnabled } from "../lib/settings";
import { applyStateCommand } from "../lib/state";
import { finishSyncRun, startSyncRun } from "../lib/sync-runs";
import { makeCard, twoPhones } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

let test: TestDatabase;
let db: Database.Database;
let repos: Repositories;
const ids: Record<string, number> = {};

function seed(
  externalId: string,
  overrides: Parameters<typeof makeCard>[0],
  seenDaysAgo: number,
): number {
  const seen = new Date(NOW.getTime() - seenDaysAgo * DAY);
  return upsertVacancy(db, makeCard({ externalId, ...overrides }), seen).id;
}

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
  repos = createDesktopRepositories(db);
  ids.fresh = seed(
    "15_1",
    { title: "Вакансия 1", publishedAt: "2026-12-09T10:00:00.000Z", contacts: twoPhones },
    1,
  );
  ids.old = seed("15_2", { title: "Вакансия 2", publishedAt: "2026-12-05T10:00:00.000Z" }, 30);
  ids.favorite = seed("15_3", { title: "Вакансия 3", publishedAt: "2026-12-08T10:00:00.000Z" }, 30);
  ids.responded = seed("15_4", { title: "Вакансия 4", publishedAt: "2026-12-07T10:00:00.000Z" }, 30);
  ids.archived = seed("15_5", { title: "Вакансия 5", publishedAt: "2026-12-04T10:00:00.000Z" }, 60);
  ids.hidden = seed("15_6", { title: "Вакансия 6", publishedAt: "2026-12-03T10:00:00.000Z" }, 30);
  ids.hiddenEmployer = seed(
    "15_7",
    { title: "Вакансия 7", unp: "200000000", publishedAt: "2026-12-02T10:00:00.000Z" },
    30,
  );

  setVacancyState(db, ids.favorite, { status: "favorite" });
  setVacancyState(db, ids.responded, { status: "responded", note: "ждём ответа" });
  setVacancyState(db, ids.hidden, { status: "hidden" });
  hideEmployer(db, "200000000", "ООО Скрытое");
  db.prepare("UPDATE vacancies SET removed_at = ? WHERE id = ?").run(
    "2026-12-01T00:00:00.000Z",
    ids.archived,
  );
});

afterEach(() => test.close());

describe("resolveTab", () => {
  it("accepts every tab name", async () => {
    for (const tab of TAB_ORDER) expect(resolveTab(tab)).toBe(tab);
  });

  it("falls back to the unmarked tab for a missing or unknown value", async () => {
    expect(resolveTab(undefined)).toBe("unmarked");
    expect(resolveTab("")).toBe("unmarked");
    expect(resolveTab("bogus")).toBe("unmarked");
  });

  it("takes the first value when the parameter repeats", async () => {
    expect(resolveTab(["responded", "all"])).toBe("responded");
  });
});

describe("tabHref", () => {
  it("leaves the default tab out of the address", async () => {
    expect(tabHref("unmarked")).toBe("/");
  });

  it("names every other tab in the address", async () => {
    expect(tabHref("all")).toBe("/?tab=all");
    expect(tabHref("hidden")).toBe("/?tab=hidden");
  });
});

describe("buildListPage", () => {
  it("keeps the seven tabs in the design order with Russian labels", async () => {
    expect((await buildListPage(repos, "all", NOW)).tabs.map((tab) => tab.label)).toEqual([
      TAB_LABEL.unmarked,
      TAB_LABEL.all,
      TAB_LABEL.new,
      TAB_LABEL.favorite,
      TAB_LABEL.responded,
      TAB_LABEL.archived,
      TAB_LABEL.hidden,
    ]);
    expect((await buildListPage(repos, "all", NOW)).tabs.map((tab) => tab.label)).toEqual([
      "Без метки",
      "Все",
      "Новые",
      "Избранное",
      "Ответил",
      "Архивные",
      "Скрытые",
    ]);
  });

  it("counts exactly what each tab lists", async () => {
    const page = await buildListPage(repos, "all", NOW);
    expect(page.tabs).toHaveLength(7);
    for (const tab of page.tabs) {
      expect(tab.count).toBe(listVacancies(db, tab.tab, NOW).length);
    }
  });

  it("opens on the unmarked tab and keeps the all count in the header", async () => {
    const page = await buildListPage(repos, undefined, NOW);
    expect(page.tab).toBe("unmarked");
    expect(page.tabCount).toBe(listVacancies(db, "unmarked", NOW).length);
    expect(page.total).toBe(listVacancies(db, "all", NOW).length);
    expect(page.tabCount).toBeLessThan(page.total);
  });

  it("returns the rows of the requested tab", async () => {
    const page = await buildListPage(repos, "responded", NOW);
    expect(page.tab).toBe("responded");
    expect(page.vacancies.map((row) => row.title)).toEqual(["Вакансия 4"]);
  });

  it("falls back to the default tab for an unknown value and still shows data", async () => {
    const page = await buildListPage(repos, "bogus", NOW);
    expect(page.tab).toBe("unmarked");
    expect(page.vacancies.length).toBeGreaterThan(0);
  });

  it("reports how many vacancies are live in the database", async () => {
    const page = await buildListPage(repos, "archived", NOW);
    expect(page.total).toBe(listVacancies(db, "all", NOW).length);
  });

  it("has no sync information before the first run", async () => {
    const page = await buildListPage(repos, "all", NOW);
    expect(page.lastCompletedAt).toBeNull();
    expect(page.sync.current).toBeNull();
    expect(page.sync.last).toBeNull();
    expect(page.sync.lastCompleted).toBeNull();
    expect(page.sync.autoSyncEnabled).toBe(true);
    expect(page.sync.autoSyncDue).toBe(true);
  });

  it("reports the last completed run, a running crawl and a failure", async () => {
    const doneAt = new Date(NOW.getTime() - 3_500_000);
    const done = startSyncRun(db, null, new Date(NOW.getTime() - 3_600_000));
    finishSyncRun(db, done.id, "ok", undefined, doneAt);

    let page = await buildListPage(repos, "all", NOW);
    expect(page.lastCompletedAt).toBe(doneAt.toISOString());
    expect(page.sync.current).toBeNull();
    expect(page.sync.lastCompleted?.id).toBe(done.id);

    const failedAt = new Date(NOW.getTime() - 500_000);
    const failed = startSyncRun(db, null, new Date(NOW.getTime() - 600_000));
    finishSyncRun(db, failed.id, "failed", { error: "page 3: 502" }, failedAt);

    page = await buildListPage(repos, "all", NOW);
    expect(page.sync.last).toEqual(
      expect.objectContaining({ id: failed.id, status: "failed", error: "page 3: 502" }),
    );
    expect(page.lastCompletedAt).toBe(doneAt.toISOString());

    startSyncRun(db, null, new Date(NOW.getTime() - 60_000));
    page = await buildListPage(repos, "all", NOW);
    expect(page.sync.current?.status).toBe("running");
  });

  it("keeps the automatic refresh off when the switch says so", async () => {
    setAutoSyncEnabled(db, false);
    const page = await buildListPage(repos, "all", NOW);
    expect(page.sync.autoSyncEnabled).toBe(false);
    expect(page.sync.autoSyncDue).toBe(false);
  });

  it("stops asking for a crawl once the last one is fresh", async () => {
    const run = startSyncRun(db, null, new Date(NOW.getTime() - 2_000));
    finishSyncRun(db, run.id, "partial", undefined, new Date(NOW.getTime() - 1_000));
    expect((await buildListPage(repos, "all", new Date(NOW.getTime() + 60_000))).sync.autoSyncDue).toBe(false);
  });

  it("treats a partial run as a completed one", async () => {
    const doneAt = new Date(NOW.getTime() - 1_000);
    const run = startSyncRun(db, null, new Date(NOW.getTime() - 2_000));
    finishSyncRun(db, run.id, "partial", undefined, doneAt);
    expect((await buildListPage(repos, "all", NOW)).lastCompletedAt).toBe(doneAt.toISOString());
  });

  it("renders every row when the tab fits in one page", async () => {
    const page = await buildListPage(repos, "all", NOW);
    expect(page.tabCount).toBe(4);
    expect(page.vacancies).toHaveLength(4);
  });

  it("renders only the depth the address asks for", async () => {
    const big = createTestDatabase();
    try {
      for (let i = 0; i < 70; i += 1) {
        upsertVacancy(
          big.db,
          makeCard({ externalId: `15_${100 + i}`, title: `Вакансия ${i}` }),
          NOW,
        );
      }

      const first = await buildListPage(createDesktopRepositories(big.db), "all", NOW);
      expect(first.tabCount).toBe(70);
      expect(first.vacancies).toHaveLength(60);

      const deeper = await buildListPage(createDesktopRepositories(big.db), "all", NOW, "120");
      expect(deeper.vacancies).toHaveLength(70);

      const junk = await buildListPage(createDesktopRepositories(big.db), "all", NOW, "abc");
      expect(junk.vacancies).toHaveLength(60);
    } finally {
      big.close();
    }
  });

  it("returns an empty page for an empty database", async () => {
    const empty = createTestDatabase();
    try {
      const page = await buildListPage(createDesktopRepositories(empty.db), "all", NOW);
      expect(page.vacancies).toEqual([]);
      expect(page.total).toBe(0);
      expect(page.tabs.every((tab) => tab.count === 0)).toBe(true);
      expect(page.lastCompletedAt).toBeNull();
    } finally {
      empty.close();
    }
  });
});

describe("buildListPage and the undo strip", () => {
  it("carries the chips the strip shows, newest first", async () => {
    const repos = createDesktopRepositories(db);
    await applyStateCommand(repos, { action: "status", id: ids.favorite, status: "hidden" }, NOW);
    await applyStateCommand(
      repos,
      { action: "status", id: ids.responded, status: "favorite" },
      new Date(NOW.getTime() + 1000),
    );

    const page = await buildListPage(repos, "all", NOW);
    expect(page.recentActions.map((chip) => chip.title)).toEqual(["Вакансия 4", "Вакансия 3"]);
    expect(page.recentActions[0].nextStatus).toBe("favorite");
  });

  it("carries none on a fresh base", async () => {
    expect((await buildListPage(repos, "all", NOW)).recentActions).toEqual([]);
  });
});

describe("search in the list page", () => {
  it("carries the query into every tab link", async () => {
    expect(tabHref("all", "грузчик")).toContain("tab=all");
    expect(tabHref("all", "грузчик")).toContain("q=");
    expect(tabHref("all")).toBe("/?tab=all");
  });

  it("reports the query and how many rows match in the tab", async () => {
    const page = await buildListPage(repos, "all", NOW, undefined, "Вакансия 1");
    expect(page.query).toBe("Вакансия 1");
    expect(page.matchCount).toBe(1);
    expect(page.tabCount).toBe(4);
    expect(page.vacancies.map((row) => row.title)).toEqual(["Вакансия 1"]);
  });

  it("stays inside the tab the address names", async () => {
    expect((await buildListPage(repos, "unmarked", NOW, undefined, "Вакансия 4")).matchCount).toBe(0);
    expect((await buildListPage(repos, "responded", NOW, undefined, "Вакансия 4")).matchCount).toBe(1);
  });

  it("pages a search: a huge ?shown is clamped to the match count", async () => {
    const big = createTestDatabase();
    try {
      for (let i = 0; i < 70; i += 1) {
        upsertVacancy(
          big.db,
          makeCard({ externalId: `15_${100 + i}`, title: `Вакансия ${i}` }),
          NOW,
        );
      }
      const page = await buildListPage(createDesktopRepositories(big.db), "all", NOW, "9999", "Вакансия");
      expect(page.matchCount).toBe(70);
      expect(page.vacancies).toHaveLength(70);
    } finally {
      big.close();
    }
  });

  it("ignores a blank query", async () => {
    const page = await buildListPage(repos, "all", NOW, undefined, "   ");
    expect(page.query).toBeNull();
    expect(page.matchCount).toBeNull();
    expect(page.vacancies).toHaveLength(4);
  });
});

describe("buildListPage with a tag filter", () => {
  it("reads the filter from the query string and drops unknown ids", async () => {
    const tag = createTag(db, "Склад", "ochre");
    setVacancyTag(db, ids.fresh, tag.id, true);

    const page = await buildListPage(repos, "all", NOW, undefined, undefined, `${tag.id}.999`, undefined);
    expect(page.filter).toEqual({ ids: [tag.id], mode: "all" });
  });

  it("counts the rows the filter leaves and keeps the tab counters untouched", async () => {
    const tag = createTag(db, "Склад", "ochre");
    setVacancyTag(db, ids.fresh, tag.id, true);

    const whole = await buildListPage(repos, "all", NOW);
    const filtered = await buildListPage(repos, "all", NOW, undefined, undefined, String(tag.id), undefined);

    expect(filtered.matchCount).toBe(1);
    expect(filtered.vacancies.map((row) => row.id)).toEqual([ids.fresh]);
    expect(filtered.tabs).toEqual(whole.tabs);
    expect(filtered.total).toBe(whole.total);
    expect(filtered.tabCount).toBe(whole.tabCount);
  });

  it("keeps a selected tag the tab does not use, with a zero, so it can be unselected", async () => {
    const tag = createTag(db, "Только архив", "grey");
    setVacancyTag(db, ids.hidden, tag.id, true);

    const plain = await buildListPage(repos, "all", NOW);
    expect(plain.tagBar.some((row) => row.id === tag.id)).toBe(false);

    const selected = await buildListPage(repos, "all", NOW, undefined, undefined, String(tag.id), undefined);
    expect(selected.tagBar).toEqual([{ ...tag, count: 0 }]);
    expect(selected.matchCount).toBe(0);
  });

  it("shows the tab's tags with their counts, alphabetically", async () => {
    const warehouse = createTag(db, "Склад", "ochre");
    const delivery = createTag(db, "Доставка", "green");
    setVacancyTag(db, ids.fresh, warehouse.id, true);
    setVacancyTag(db, ids.old, delivery.id, true);

    const page = await buildListPage(repos, "all", NOW);
    expect(page.tagBar.map((row) => [row.name, row.count])).toEqual([
      ["Доставка", 1],
      ["Склад", 1],
    ]);
    expect(page.matchCount).toBeNull();
  });

  it("carries the mode it was given, and falls back to «all» for an unknown one", async () => {
    const tag = createTag(db, "Склад", "ochre");
    expect((await buildListPage(repos, "all", NOW, undefined, undefined, String(tag.id), "ANY")).filter.mode).toBe(
      "all",
    );
    expect((await buildListPage(repos, "all", NOW, undefined, undefined, String(tag.id), "any")).filter.mode).toBe(
      "any",
    );
    expect((await buildListPage(repos, "all", NOW, undefined, undefined, String(tag.id), "none")).filter.mode).toBe(
      "none",
    );
  });

  it("has no bar and no match count when nothing is tagged", async () => {
    const page = await buildListPage(repos, "all", NOW);
    expect(page.tagBar).toEqual([]);
    expect(page.matchCount).toBeNull();
    expect(page.filter).toEqual({ ids: [], mode: "all" });
  });

  it("leaves the untagged count at zero when no bar will be shown", async () => {
    expect((await buildListPage(repos, "all", NOW)).untaggedCount).toBe(0);
  });

  it("counts the untagged rows for the chip whenever the bar is shown", async () => {
    const tag = createTag(db, "Склад", "ochre");
    setVacancyTag(db, ids.fresh, tag.id, true);
    expect((await buildListPage(repos, "all", NOW)).untaggedCount).toBe(3);
  });
});
