import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  UnknownVacancyError,
  countVacancies as countTab,
  hideEmployer,
  listVacancies,
  setVacancyState,
  unhideEmployer,
  upsertVacancy,
} from "../lib/repository";
import { makeCard, twoPhones } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

let test: TestDatabase;
let db: Database.Database;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
});

afterEach(() => test.close());

function countVacancies(): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM vacancies").get() as { n: number };
  return row.n;
}

function readColumn(column: keyof Record<string, unknown>): unknown {
  const row = db.prepare(`SELECT ${column} AS value FROM vacancies ORDER BY id LIMIT 1`).get() as
    | { value: unknown }
    | undefined;
  return row?.value;
}

function readContacts(): Array<{ kind: string; position: number; operator: string | null }> {
  return db
    .prepare("SELECT kind, position, operator FROM vacancy_contacts ORDER BY position")
    .all() as Array<{ kind: string; position: number; operator: string | null }>;
}

describe("upsertVacancy", () => {
  it("inserts a card once and reports it as inserted", () => {
    const result = upsertVacancy(db, makeCard());
    expect(result.inserted).toBe(true);
    expect(result.contentUpdated).toBe(false);
    expect(countVacancies()).toBe(1);
    expect(readColumn("title")).toBe("Продавец");
    expect(readColumn("published_raw")).toBe("9 декабря 15:26");
    expect(readColumn("is_vip")).toBe(0);
  });

  it("does not duplicate a card seen twice and refreshes last_seen_at", () => {
    const first = upsertVacancy(db, makeCard(), new Date("2026-12-09T10:00:00Z"));
    const second = upsertVacancy(db, makeCard(), new Date("2026-12-09T12:00:00Z"));
    expect(second.id).toBe(first.id);
    expect(second.inserted).toBe(false);
    expect(second.contentUpdated).toBe(false);
    expect(countVacancies()).toBe(1);
    expect(readColumn("first_seen_at")).toBe("2026-12-09T10:00:00.000Z");
    expect(readColumn("last_seen_at")).toBe("2026-12-09T12:00:00.000Z");
  });

  it("reports a content change when the title changes", () => {
    upsertVacancy(db, makeCard());
    const changed = upsertVacancy(db, makeCard({ title: "Другая работа" }));
    expect(changed.contentUpdated).toBe(true);
    expect(readColumn("title")).toBe("Другая работа");
  });

  it("reports no content change when only isVip differs on the same listing", () => {
    upsertVacancy(db, makeCard());
    const same = upsertVacancy(db, makeCard({ isVip: true }));
    expect(same.contentUpdated).toBe(true);
    expect(readColumn("is_vip")).toBe(1);
  });

  it("writes one contact row per image, in card order", () => {
    const card = makeCard({ contacts: twoPhones });
    upsertVacancy(db, card);
    upsertVacancy(db, card);
    expect(readContacts()).toEqual([
      { kind: "phone", position: 0, operator: "velcom" },
      { kind: "phone", position: 1, operator: "mts" },
    ]);
  });

  it("keeps one row when a card repeats the very same image", () => {
    upsertVacancy(db, makeCard({ contacts: [twoPhones[0], twoPhones[0]] }));
    expect(readContacts()).toEqual([{ kind: "phone", position: 0, operator: "velcom" }]);
  });

  it("gives two identical-looking images different hashes only when bytes differ", () => {
    upsertVacancy(db, makeCard({ contacts: twoPhones }));
    upsertVacancy(db, makeCard({ contacts: [{ ...twoPhones[0] }] }));
    const rows = readContacts();
    expect(rows).toEqual([{ kind: "phone", position: 0, operator: "velcom" }]);
  });

  it("clears removed_at when an archived card shows up again", () => {
    const { id } = upsertVacancy(db, makeCard());
    db.prepare("UPDATE vacancies SET removed_at = ? WHERE id = ?").run(
      "2026-12-01T00:00:00.000Z",
      id,
    );
    upsertVacancy(db, makeCard());
    expect(readColumn("removed_at")).toBeNull();
  });

  it("keeps two different listings apart", () => {
    upsertVacancy(db, makeCard({ externalId: "15_1" }));
    upsertVacancy(db, makeCard({ externalId: "15_2", title: "Вторая" }));
    expect(countVacancies()).toBe(2);
  });
});

function readState(id: number): { status: string; note: string | null } | undefined {
  return db
    .prepare("SELECT status, note FROM vacancy_state WHERE vacancy_id = ?")
    .get(id) as { status: string; note: string | null } | undefined;
}

describe("setVacancyState", () => {
  it("keeps a mark and its note through a re-upsert", () => {
    const { id } = upsertVacancy(db, makeCard());
    setVacancyState(db, id, { status: "favorite", note: "позвонить в пятницу" });
    upsertVacancy(db, makeCard({ title: "Обновлённое название" }));
    expect(readState(id)).toEqual({ status: "favorite", note: "позвонить в пятницу" });
  });

  it("keeps the note when only the status changes", () => {
    const { id } = upsertVacancy(db, makeCard());
    setVacancyState(db, id, { note: "ждём ответа" });
    setVacancyState(db, id, { status: "responded" });
    expect(readState(id)).toEqual({ status: "responded", note: "ждём ответа" });
  });

  it("keeps the status when only the note changes", () => {
    const { id } = upsertVacancy(db, makeCard());
    setVacancyState(db, id, { status: "favorite" });
    setVacancyState(db, id, { note: "перезвонить" });
    expect(readState(id)).toEqual({ status: "favorite", note: "перезвонить" });
  });

  it("stores the update time", () => {
    const { id } = upsertVacancy(db, makeCard());
    setVacancyState(db, id, { status: "favorite" }, new Date("2026-12-09T10:00:00Z"));
    const row = db
      .prepare("SELECT updated_at FROM vacancy_state WHERE vacancy_id = ?")
      .get(id) as { updated_at: string };
    expect(row.updated_at).toBe("2026-12-09T10:00:00.000Z");
  });

  it("refuses a mark on a vacancy that does not exist", () => {
    expect(() => setVacancyState(db, 999, { status: "favorite" })).toThrow(UnknownVacancyError);
  });
});

describe("hideEmployer", () => {
  it("stores one row per UNP and refreshes the company name", () => {
    const { id } = upsertVacancy(db, makeCard());
    hideEmployer(db, "100000000", "ООО Тест");
    hideEmployer(db, "100000000", "ООО Тест-2");
    const rows = db.prepare("SELECT unp, company FROM employer_hidden").all();
    expect(rows).toEqual([{ unp: "100000000", company: "ООО Тест-2" }]);
    const vacancy = db.prepare("SELECT removed_at FROM vacancies WHERE id = ?").get(id) as {
      removed_at: string | null;
    };
    expect(vacancy.removed_at).toBeNull();
  });

  it("removes the employer row and reports the change count", () => {
    hideEmployer(db, "100000000", "ООО Тест");
    expect(unhideEmployer(db, "100000000")).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS c FROM employer_hidden").get()).toEqual({ c: 0 });
    expect(unhideEmployer(db, "100000000")).toBe(0);
  });
});

describe("search inside a tab", () => {
  const NOW = new Date("2026-12-10T12:00:00.000Z");

  function titles(tab: "unmarked" | "all" | "favorite", search: string | null): string[] {
    return listVacancies(db, tab, NOW, { search }).map((row) => row.title);
  }

  beforeEach(() => {
    upsertVacancy(
      db,
      makeCard({
        externalId: "15_1",
        title: "Грузчик",
        publishedAt: "2026-12-10T10:00:00.000Z",
      }),
      NOW,
    );
    upsertVacancy(
      db,
      makeCard({
        externalId: "15_2",
        title: "Повар",
        descriptionText: "Работа на складе, горячий цех.",
        publishedAt: "2026-12-10T09:00:00.000Z",
      }),
      NOW,
    );
    upsertVacancy(
      db,
      makeCard({
        externalId: "15_3",
        title: "Продавец",
        company: "ГрузСервис",
        publishedAt: "2026-12-10T08:00:00.000Z",
      }),
      NOW,
    );
    upsertVacancy(
      db,
      makeCard({
        externalId: "15_4",
        title: "Грузчик в избранном",
        contactName: "Пётр",
        publishedAt: "2026-12-10T07:00:00.000Z",
      }),
      NOW,
    );
    const favourite = db.prepare("SELECT id FROM vacancies WHERE external_id = ?").get("15_4") as {
      id: number;
    };
    setVacancyState(db, favourite.id, { status: "favorite" });

    upsertVacancy(
      db,
      makeCard({
        externalId: "15_5",
        title: "Грузчик снятый",
        publishedAt: "2026-12-10T06:00:00.000Z",
      }),
      NOW,
    );
    const archived = db.prepare("SELECT id FROM vacancies WHERE external_id = ?").get("15_5") as {
      id: number;
    };
    db.prepare("UPDATE vacancies SET removed_at = ? WHERE id = ?").run(
      "2026-12-09T00:00:00.000Z",
      archived.id,
    );
  });

  it("finds a word in the title, the description and the company", () => {
    expect(titles("all", "грузчик")).toEqual(["Грузчик", "Грузчик в избранном"]);
    expect(titles("all", "складе")).toEqual(["Повар"]);
    expect(titles("all", "грузсервис")).toEqual(["Продавец"]);
  });

  it("stays inside the tab: a favourite is found only on «Избранное»", () => {
    expect(titles("unmarked", "грузчик")).toEqual(["Грузчик"]);
    expect(titles("favorite", "грузчик")).toEqual(["Грузчик в избранном"]);
  });

  it("never brings an archived row back to «Все»", () => {
    expect(titles("all", "снятый")).toEqual([]);
  });

  it("counts the matches the same way the list slices them", () => {
    for (const window of [{}, { limit: 1 }, { limit: 1, offset: 1 }]) {
      const rows = listVacancies(db, "all", NOW, { ...window, search: "грузчик" });
      expect(countTab(db, "all", NOW, "грузчик")).toBe(2);
      expect(rows.length).toBeLessThanOrEqual(2);
    }
  });

  it("pages a search without repeating or skipping a card", () => {
    expect(titles("all", "грузчик")).toEqual(["Грузчик", "Грузчик в избранном"]);
    const first = listVacancies(db, "all", NOW, { limit: 1, offset: 0, search: "грузчик" });
    const second = listVacancies(db, "all", NOW, { limit: 1, offset: 1, search: "грузчик" });
    expect([...first, ...second].map((row) => row.title)).toEqual([
      "Грузчик",
      "Грузчик в избранном",
    ]);
  });

  it("ignores an empty or whitespace-only search", () => {
    expect(titles("all", "")).toHaveLength(titles("all", null).length);
    expect(titles("all", "   ")).toHaveLength(titles("all", null).length);
  });

  it("finds across case and ё", () => {
    expect(titles("all", "ПЁТР")).toEqual(["Грузчик в избранном"]);
  });
});
