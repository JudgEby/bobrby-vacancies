import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";

import { EMPTY_TAG_FILTER } from "../lib/tag-filter";
import type { TagFilterMode } from "../lib/tag-filter";
import {
  countVacancies,
  createTag,
  getVacancy,
  listVacancies,
  resolveTagFilter,
  setVacancyTag,
  upsertVacancy,
} from "../lib/repository";

import { makeCard } from "./helpers/card";
import { createTestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-14T12:00:00.000Z");

let db: Database.Database;
let close: () => void;
let delivery: number;
let urgent: number;

/**
 * Four cards of the «Все» tab: A carries both tags, B only «Доставка», C only
 * «Срочно», D none. Every test below reads this one shape.
 */
beforeEach(() => {
  ({ db, close } = createTestDatabase());
  const a = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Продавец" }), NOW).id;
  const b = upsertVacancy(db, makeCard({ externalId: "15_2", title: "Грузчик" }), NOW).id;
  const c = upsertVacancy(db, makeCard({ externalId: "15_3", title: "Кассир" }), NOW).id;
  upsertVacancy(db, makeCard({ externalId: "15_4", title: "Уборщик" }), NOW);
  delivery = createTag(db, "Доставка", "green").id;
  urgent = createTag(db, "Срочно", "rose").id;
  setVacancyTag(db, a, delivery, true);
  setVacancyTag(db, a, urgent, true);
  setVacancyTag(db, b, delivery, true);
  setVacancyTag(db, c, urgent, true);
});

afterEach(() => {
  close();
});

function titles(filter: { ids: number[]; mode: TagFilterMode }, search: string | null = null) {
  return listVacancies(db, "all", NOW, { filter, search }).map((row) => row.title);
}

describe("filtering a tab by tags", () => {
  it("shows only the cards carrying every selected tag in «all» mode", () => {
    expect(titles({ ids: [delivery, urgent], mode: "all" })).toEqual(["Продавец"]);
  });

  it("shows the cards carrying any selected tag in «any» mode", () => {
    expect(titles({ ids: [delivery, urgent], mode: "any" }).sort()).toEqual([
      "Грузчик",
      "Кассир",
      "Продавец",
    ]);
  });

  it("keeps only the cards carrying none of the selected tags", () => {
    expect(titles({ ids: [delivery, urgent], mode: "none" })).toEqual(["Уборщик"]);
  });

  it("keeps a card that carries one tag but not the other", () => {
    expect(titles({ ids: [delivery], mode: "none" }).sort()).toEqual(["Кассир", "Уборщик"]);
  });

  it("counts exactly what the list returns", () => {
    const filter = { ids: [delivery, urgent], mode: "all" as const };
    expect(countVacancies(db, "all", NOW, null, filter)).toBe(
      listVacancies(db, "all", NOW, { filter }).length,
    );
    const any = { ids: [delivery, urgent], mode: "any" as const };
    expect(countVacancies(db, "all", NOW, null, any)).toBe(3);
    const none = { ids: [delivery, urgent], mode: "none" as const };
    expect(countVacancies(db, "all", NOW, null, none)).toBe(1);
  });

  it("leaves the tab alone when nothing is selected", () => {
    expect(countVacancies(db, "all", NOW, null, EMPTY_TAG_FILTER)).toBe(4);
    expect(titles(EMPTY_TAG_FILTER)).toHaveLength(4);
  });

  it("combines a search word with tags", () => {
    expect(titles({ ids: [delivery], mode: "all" }, "грузчик")).toEqual(["Грузчик"]);
    expect(titles({ ids: [urgent], mode: "all" }, "грузчик")).toEqual([]);
    expect(titles({ ids: [delivery], mode: "none" }, "уборщик")).toEqual(["Уборщик"]);
    expect(titles({ ids: [delivery], mode: "none" }, "грузчик")).toEqual([]);
  });

  it("pages the filtered rows, not the tab's rows", () => {
    const page = listVacancies(db, "all", NOW, {
      filter: { ids: [delivery, urgent], mode: "any" },
      limit: 2,
      offset: 0,
    });
    const next = listVacancies(db, "all", NOW, {
      filter: { ids: [delivery, urgent], mode: "any" },
      limit: 2,
      offset: 2,
    });
    expect(page).toHaveLength(2);
    expect(next).toHaveLength(1);
  });
});

describe("the tags a card carries", () => {
  it("lists them alphabetically and gives an untagged card none", () => {
    const rows = listVacancies(db, "all", NOW);
    const byTitle = new Map(rows.map((row) => [row.title, row.tags.map((tag) => tag.name)]));
    expect(byTitle.get("Продавец")).toEqual(["Доставка", "Срочно"]);
    expect(byTitle.get("Грузчик")).toEqual(["Доставка"]);
    expect(byTitle.get("Уборщик")).toEqual([]);
  });

  it("carries them through the detail read too", () => {
    const rows = listVacancies(db, "all", NOW);
    const seller = rows.find((row) => row.title === "Продавец")!;
    expect(getVacancy(db, seller.id)?.tags.map((tag) => tag.name)).toEqual(["Доставка", "Срочно"]);
  });
});

describe("resolveTagFilter", () => {
  it("drops ids the dictionary does not hold", () => {
    expect(resolveTagFilter(db, "1.999", undefined)).toEqual({ ids: [1], mode: "all" });
    expect(resolveTagFilter(db, "999", undefined)).toEqual(EMPTY_TAG_FILTER);
  });

  it("keeps a real id and its mode", () => {
    expect(resolveTagFilter(db, String(delivery), "any")).toEqual({
      ids: [delivery],
      mode: "any",
    });
    expect(resolveTagFilter(db, String(delivery), "none")).toEqual({
      ids: [delivery],
      mode: "none",
    });
  });
});

describe("the new tab's window", () => {
  it("keeps the date window inside the tag filter", () => {
    const old = new Date(NOW.getTime() - 10 * 24 * 60 * 60 * 1000);
    const fresh = upsertVacancy(db, makeCard({ externalId: "15_9", title: "Свежий" }), NOW).id;
    const stale = upsertVacancy(db, makeCard({ externalId: "15_8", title: "Старый" }), old).id;
    const tag = createTag(db, "Смены", "teal").id;
    setVacancyTag(db, fresh, tag, true);
    setVacancyTag(db, stale, tag, true);

    expect(
      listVacancies(db, "new", NOW, { filter: { ids: [tag], mode: "all" } }).map(
        (row) => row.title,
      ),
    ).toEqual(["Свежий"]);
    expect(countVacancies(db, "new", NOW, null, { ids: [tag], mode: "all" })).toBe(1);
  });
});
