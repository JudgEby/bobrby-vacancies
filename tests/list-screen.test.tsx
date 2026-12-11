import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

import HomePage from "../app/page";
import { closeDatabase, getDatabase } from "../lib/db";
import { upsertVacancy } from "../lib/repository";
import { finishSyncRun, startSyncRun } from "../lib/sync-runs";
import { makeCard } from "./helpers/card";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-list-screen-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  getDatabase();
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("HomePage", () => {
  it("keeps a top-level heading the sidebar's link cannot carry", async () => {
    const tree = await HomePage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(tree);

    expect(html).toMatch(/<h1[^>]*class="sr-only"[^>]*>Вакансии Бобруйска<\/h1>/);
    expect(html).toContain("Здесь пока пусто");
  });
});

describe("HomePage first run", () => {
  function render(): Promise<string> {
    return HomePage({ searchParams: Promise.resolve({}) }).then((tree) =>
      renderToStaticMarkup(tree),
    );
  }

  it("explains the first collection while a crawl is running", async () => {
    startSyncRun(getDatabase(), 4242, new Date());

    const html = await render();
    expect(html).toContain("Идёт сбор вакансий");
    expect(html).not.toContain("Здесь пока пусто");
  });

  it("shows the failure and the way out when the first crawl failed", async () => {
    const db = getDatabase();
    const run = startSyncRun(db, 4242, new Date());
    finishSyncRun(db, run.id, "failed", { error: "page 1: 502" }, new Date());

    const html = await render();
    expect(html).toContain("Собрать вакансии не удалось");
    expect(html).toContain("page 1: 502");
    expect(html).toContain("«Обновить»");
  });
});

describe("HomePage search", () => {
  function render(params: Record<string, string>): Promise<string> {
    return HomePage({ searchParams: Promise.resolve(params) }).then((tree) =>
      renderToStaticMarkup(tree),
    );
  }

  it("shows the search field above the tabs", async () => {
    const html = await render({});
    expect(html).toContain('class="search-bar"');
    expect(html.indexOf('class="search-bar"')).toBeLessThan(html.indexOf('class="tabs"'));
  });

  it("prints how many were found and offers «Сбросить»", async () => {
    const db = getDatabase();
    upsertVacancy(db, makeCard({ externalId: "15_1", title: "Грузчик на склад" }));
    upsertVacancy(db, makeCard({ externalId: "15_2", title: "Грузчик-мебельщик" }));
    upsertVacancy(db, makeCard({ externalId: "15_3", title: "Продавец" }));

    const html = await render({ q: "грузчик" });
    expect(html).toContain("Найдено 2");
    expect(html).toContain("Сбросить");
    // The line belongs right under the search field, above the tabs.
    expect(html.indexOf('class="search-bar"')).toBeLessThan(html.indexOf('class="search-result"'));
    expect(html.indexOf('class="search-result"')).toBeLessThan(html.indexOf('class="tabs"'));
  });

  it("points an empty search at «Все»", async () => {
    const db = getDatabase();
    upsertVacancy(db, makeCard({ externalId: "15_1", title: "Грузчик на склад" }));

    const html = await render({ q: "сварщик" });
    expect(html).toContain("ничего не нашлось");
    expect(html).toContain("Поискать во вкладке");
    expect(html).toContain("tab=all");
  });
});
