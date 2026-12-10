import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  countVacancies,
  getVacancy,
  hideEmployer,
  listVacancies,
  setVacancyState,
  unhideEmployer,
  upsertVacancy,
} from "../lib/repository";
import { makeCard, twoPhones } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

let test: TestDatabase;
let db: Database.Database;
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
  ids.noUnp = seed(
    "15_8",
    { title: "Вакансия 8", unp: null, publishedAt: "2026-12-06T10:00:00.000Z" },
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

function titles(tab: Parameters<typeof listVacancies>[1]): string[] {
  return listVacancies(db, tab, NOW).map((row) => row.title);
}

describe("listVacancies", () => {
  it("shows live, unmarked vacancies plus marked ones on the all tab", () => {
    expect(titles("all")).toEqual([
      "Вакансия 1",
      "Вакансия 3",
      "Вакансия 4",
      "Вакансия 8",
      "Вакансия 2",
    ]);
  });

  it("lists only live unmarked vacancies on the unmarked tab", () => {
    expect(titles("unmarked")).toEqual(["Вакансия 1", "Вакансия 8", "Вакансия 2"]);
  });

  it("keeps a vacancy with a note but no mark on the unmarked tab", () => {
    setVacancyState(db, ids.old, { note: "позвонить в пятницу" });
    expect(titles("unmarked")).toContain("Вакансия 2");
  });

  it("puts vacancies first seen within three days on the new tab", () => {
    const rows = listVacancies(db, "new", NOW);
    expect(rows.map((row) => row.title)).toEqual(["Вакансия 1"]);
    expect(rows[0].isNew).toBe(true);
  });

  it("marks old vacancies as not new", () => {
    const rows = listVacancies(db, "all", NOW);
    expect(rows.find((row) => row.title === "Вакансия 2")?.isNew).toBe(false);
  });

  it("lists only favourites on the favorite tab", () => {
    const rows = listVacancies(db, "favorite", NOW);
    expect(rows.map((row) => row.title)).toEqual(["Вакансия 3"]);
    expect(rows[0].status).toBe("favorite");
  });

  it("lists answered vacancies with their note on the responded tab", () => {
    const rows = listVacancies(db, "responded", NOW);
    expect(rows.map((row) => row.title)).toEqual(["Вакансия 4"]);
    expect(rows[0].note).toBe("ждём ответа");
  });

  it("lists removed vacancies on the archived tab", () => {
    const rows = listVacancies(db, "archived", NOW);
    expect(rows.map((row) => row.title)).toEqual(["Вакансия 5"]);
    expect(rows[0].removedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("lists hidden vacancies and hidden employers on the hidden tab", () => {
    expect(titles("hidden")).toEqual(["Вакансия 6", "Вакансия 7"]);
  });

  it("walks the tab in windows without repeating a row", () => {
    const titlesOf = (window: { limit?: number; offset?: number }) =>
      listVacancies(db, "all", NOW, window).map((row) => row.title);

    expect(titlesOf({ limit: 2 })).toEqual(["Вакансия 1", "Вакансия 3"]);
    expect(titlesOf({ limit: 2, offset: 2 })).toEqual(["Вакансия 4", "Вакансия 8"]);
    expect(titlesOf({ limit: 2, offset: 99 })).toEqual([]);
    expect(titlesOf({})).toHaveLength(5);
  });

  it("keeps a vacancy without a UNP on the all tab after hiding an employer", () => {
    expect(titles("all")).toContain("Вакансия 8");
  });

  it("sorts by publication date descending", () => {
    const published = listVacancies(db, "all", NOW).map((row) => row.publishedAt);
    expect(published).toEqual([...published].sort().reverse());
  });

  it("returns empty lists on an empty database", () => {
    const empty = createTestDatabase();
    try {
      for (const tab of [
        "unmarked",
        "all",
        "new",
        "favorite",
        "responded",
        "archived",
        "hidden",
      ] as const) {
        expect(listVacancies(empty.db, tab, NOW)).toEqual([]);
      }
    } finally {
      empty.close();
    }
  });

  it("attaches every contact of a vacancy to its summary", () => {
    const rows = listVacancies(db, "new", NOW);
    expect(rows[0].contacts.map((contact) => contact.operator)).toEqual(["velcom", "mts"]);
  });

  it("carries the description text and the contact name for the card", () => {
    const rows = listVacancies(db, "new", NOW);
    expect(rows[0].descriptionText).toBe("Работа в магазине у дома.");
    expect(rows[0].contactName).toBe("Иван");
  });
});

describe("employer facts", () => {
  it("hides every listing of one employer and brings them back on unhide", () => {
    seed("15_9", { title: "Вакансия 9", unp: "200000000" }, 30);
    expect(titles("all")).not.toContain("Вакансия 9");
    expect(countVacancies(db, "all", NOW)).toBe(5);
    expect(unhideEmployer(db, "200000000")).toBe(1);
    expect(titles("all")).toContain("Вакансия 7");
    expect(titles("all")).toContain("Вакансия 9");
    expect(countVacancies(db, "all", NOW)).toBe(7);
    expect(unhideEmployer(db, "200000000")).toBe(0);
  });

  it("keeps a favourite of a hidden employer reachable in «Избранное»", () => {
    const favourite = seed("15_12", { title: "Вакансия 12", unp: "400000000" }, 30);
    setVacancyState(db, favourite, { status: "favorite" });
    hideEmployer(db, "400000000", "ООО Скрытое-2");
    const [row] = listVacancies(db, "favorite", NOW);
    expect(row.title).toBe("Вакансия 12");
    expect(row.hiddenByEmployer).toBe(true);
  });

  it("tells which cards are hidden through their employer", () => {
    const [row] = listVacancies(db, "hidden", NOW).filter((v) => v.title === "Вакансия 7");
    expect(row.status).toBe("none");
    expect(row.unp).toBe("200000000");
    expect(row.hiddenByEmployer).toBe(true);
    expect(row.employerListings).toBe(0);
  });

  it("counts the employer's visible listings", () => {
    seed("15_10", { title: "Вакансия 10", unp: "300000000" }, 30);
    seed("15_11", { title: "Вакансия 11", unp: "300000000" }, 30);
    const rows = listVacancies(db, "all", NOW).filter((v) => v.unp === "300000000");
    expect(rows.map((v) => v.employerListings)).toEqual([2, 2]);
    expect(rows.every((v) => v.hiddenByEmployer === false)).toBe(true);
  });

  it("reports no employer for a vacancy without UNP", () => {
    const rows = listVacancies(db, "all", NOW).filter((v) => v.title === "Вакансия 8");
    expect(rows[0].unp).toBeNull();
    expect(rows[0].hiddenByEmployer).toBe(false);
    expect(rows[0].employerListings).toBe(0);
  });
});

describe("getVacancy", () => {
  it("returns the full record with its description and contacts", () => {
    const vacancy = getVacancy(db, ids.fresh);
    expect(vacancy).not.toBeNull();
    expect(vacancy?.title).toBe("Вакансия 1");
    expect(vacancy?.descriptionText).toBe("Работа в магазине у дома.");
    expect(vacancy?.unp).toBe("100000000");
    expect(vacancy?.contacts).toHaveLength(2);
    expect(vacancy?.contacts[0].valid).toBe(false);
  });

  it("returns the mark and the note of a marked vacancy", () => {
    const vacancy = getVacancy(db, ids.responded);
    expect(vacancy?.status).toBe("responded");
    expect(vacancy?.note).toBe("ждём ответа");
  });

  it("returns null for an unknown id", () => {
    expect(getVacancy(db, 9999)).toBeNull();
  });
});
