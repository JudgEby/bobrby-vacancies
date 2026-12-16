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
import { createTag, setVacancyTag, upsertVacancy } from "../lib/repository";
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

describe("HomePage with tags", () => {
  function render(params: Record<string, string>): Promise<string> {
    return HomePage({ searchParams: Promise.resolve(params) }).then((tree) =>
      renderToStaticMarkup(tree),
    );
  }

  it("puts the bar between the tabs and the cards", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const vacancy = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    setVacancyTag(db, vacancy, delivery.id, true);

    const html = await render({});
    expect(html).toContain('class="tag-bar"');
    expect(html).toContain("Доставка");
    expect(html.indexOf('class="tabs"')).toBeLessThan(html.indexOf('class="tag-bar"'));
    expect(html.indexOf('class="tag-bar"')).toBeLessThan(html.indexOf('id="card-'));
  });

  it("says how many are left and offers to drop the tags", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const first = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    const second = upsertVacancy(db, makeCard({ externalId: "15_2", title: "Продавец" })).id;
    setVacancyTag(db, first, delivery.id, true);
    setVacancyTag(db, second, delivery.id, true);

    const html = await render({ tags: String(delivery.id) });
    expect(html).toContain("Найдено 2 с тэгами: Доставка");
    expect(html).toContain("Сбросить тэги");
    expect(html).toContain("Курьер");
  });

  it("explains an empty tag filter instead of «Здесь пока пусто»", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const warehouse = createTag(db, "Склад", "ochre");
    const vacancy = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    setVacancyTag(db, vacancy, delivery.id, true);

    const html = await render({ tags: `${delivery.id}.${warehouse.id}` });
    expect(html).toContain("С этими тэгами ничего не нашлось");
    expect(html).toContain("Сбросить тэги");
    expect(html).not.toContain("Здесь пока пусто");
  });

  it("counts the cards without the selected tags in «без них» mode", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const tagged = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    upsertVacancy(db, makeCard({ externalId: "15_2", title: "Уборщик" }));
    setVacancyTag(db, tagged, delivery.id, true);

    const html = await render({ tags: String(delivery.id), tagsMode: "none" });
    expect(html).toContain("Найдено 1 без выбранных тэгов: Доставка");
    expect(html).toContain("Уборщик");
    expect(html).not.toContain("Курьер</h2>");
  });

  it("says every card of the tab carries the tag when «без них» finds none", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const vacancy = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    setVacancyTag(db, vacancy, delivery.id, true);

    const html = await render({ tags: String(delivery.id), tagsMode: "none" });
    expect(html).toContain("Все вакансии этой вкладки несут хотя бы один из тэгов: Доставка");
  });

  it("shows only untagged vacancies in untagged mode", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const tagged = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    upsertVacancy(db, makeCard({ externalId: "15_2", title: "Уборщик" }));
    setVacancyTag(db, tagged, delivery.id, true);

    const html = await render({ tagsMode: "untagged" });
    expect(html).toContain("Найдено 1 без тэгов");
    expect(html).toContain('href="/?tagsMode=untagged"');
    expect(html).toContain("Уборщик");
    expect(html).not.toContain("Курьер</a>");
  });

  it("keeps the search word with the untagged result line", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const tagged = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    upsertVacancy(db, makeCard({ externalId: "15_2", title: "Уборщик" }));
    setVacancyTag(db, tagged, delivery.id, true);

    const html = await render({ tagsMode: "untagged", q: "уборщик" });
    expect(html).toContain("Найдено 1 по запросу «уборщик» без тэгов");
  });

  it("explains an untagged filter that finds nothing because every card carries a tag", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const vacancy = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    setVacancyTag(db, vacancy, delivery.id, true);

    const html = await render({ tagsMode: "untagged" });
    expect(html).toContain("Все вакансии этой вкладки уже с тэгами");
    expect(html).toContain("Сбросить тэги");
    expect(html).not.toContain("Здесь пока пусто");
  });

  it("never claims an empty tab is fully tagged", async () => {
    const html = await render({ tagsMode: "untagged" });
    expect(html).toContain("Здесь пока пусто");
    expect(html).not.toContain("Все вакансии этой вкладки уже с тэгами");
  });

  it("explains an untagged search that finds nothing", async () => {
    const db = getDatabase();
    const delivery = createTag(db, "Доставка", "green");
    const vacancy = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Курьер" })).id;
    setVacancyTag(db, vacancy, delivery.id, true);

    const html = await render({ tagsMode: "untagged", q: "сварщик" });
    expect(html).toContain("По запросу «сварщик» без тэгов ничего не нашлось");
    expect(html).toContain("В этой вкладке нет вакансий без тэгов с таким словом.");
  });
});
