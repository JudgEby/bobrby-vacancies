import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  readRecentActions,
  recordAction,
  undoAction,
  UndoNotFoundError,
} from "../lib/action-log";
import { chipLabel } from "../lib/action-label";
import { applyStateCommand } from "../lib/state";
import { upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let test: TestDatabase;
let db: Database.Database;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
});

afterEach(() => test.close());

function vacancy(id: string, overrides: { title?: string; unp?: string | null } = {}): number {
  return upsertVacancy(
    db,
    makeCard({
      externalId: id,
      title: overrides.title ?? "Продавец",
      unp: overrides.unp === undefined ? "100000000" : overrides.unp,
    }),
    NOW,
  ).id;
}

describe("chipLabel", () => {
  it("names a status press by the status it set", () => {
    expect(chipLabel({ action: "status", prevStatus: "none", nextStatus: "favorite" })).toBe(
      "В избранное",
    );
    expect(chipLabel({ action: "status", prevStatus: "none", nextStatus: "responded" })).toBe(
      "Ответил",
    );
    expect(chipLabel({ action: "status", prevStatus: "none", nextStatus: "hidden" })).toBe(
      "Не интересно",
    );
  });

  it("names a cleared mark by what was cleared", () => {
    expect(chipLabel({ action: "status", prevStatus: "favorite", nextStatus: "none" })).toBe(
      "Убрал из избранного",
    );
    expect(chipLabel({ action: "status", prevStatus: "hidden", nextStatus: "none" })).toBe(
      "Вернул в список",
    );
    expect(chipLabel({ action: "status", prevStatus: "responded", nextStatus: "none" })).toBe(
      "Снял отметку «ответил»",
    );
  });

  it("names the employer actions", () => {
    expect(chipLabel({ action: "hide-employer" })).toBe("Скрыл работодателя");
    expect(chipLabel({ action: "unhide-employer" })).toBe("Вернул работодателя");
  });
});

describe("recordAction", () => {
  it("keeps the newest chip first and stores what the chip must say", () => {
    const first = vacancy("1", { title: "Продавец" });
    const second = vacancy("2", { title: "Кассир" });
    recordAction(db, { action: "status", vacancyId: first, prev: "none", next: "favorite" }, NOW);
    recordAction(
      db,
      { action: "status", vacancyId: second, prev: "none", next: "responded" },
      new Date(NOW.getTime() + 1000),
    );

    const chips = readRecentActions(db);
    expect(chips.map((chip) => chip.title)).toEqual(["Кассир", "Продавец"]);
    expect(chips[0]).toMatchObject({ action: "status", nextStatus: "responded" });
  });

  it("replaces the chip of the same vacancy instead of stacking a second one", () => {
    const id = vacancy("1");
    recordAction(db, { action: "status", vacancyId: id, prev: "none", next: "favorite" }, NOW);
    recordAction(
      db,
      { action: "status", vacancyId: id, prev: "favorite", next: "hidden" },
      new Date(NOW.getTime() + 1000),
    );

    const chips = readRecentActions(db);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ prevStatus: "favorite", nextStatus: "hidden" });
  });

  it("replaces an employer chip by its UNP and keeps the company name", () => {
    const id = vacancy("1", { title: "Продавец", unp: "200000000" });
    recordAction(db, { action: "hide-employer", unp: "200000000", company: "ООО Тест" }, NOW);
    recordAction(db, { action: "unhide-employer", unp: "200000000", company: "ООО Тест" }, NOW);

    const chips = readRecentActions(db);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ action: "unhide-employer", company: "ООО Тест" });
    expect(id).toBeGreaterThan(0);
  });

  it("keeps no more than twenty chips", () => {
    for (let index = 0; index < 25; index += 1) {
      const id = vacancy(String(index + 1));
      recordAction(
        db,
        {
          action: "status",
          vacancyId: id,
          prev: "none",
          next: index % 2 === 0 ? "favorite" : "responded",
        },
        new Date(NOW.getTime() + index * 1000),
      );
    }

    expect(readRecentActions(db)).toHaveLength(20);
    expect(readRecentActions(db)[0].title).toBe("Продавец");
  });

  it("asks for no more chips than twenty whatever the caller wants", () => {
    const id = vacancy("1");
    recordAction(db, { action: "status", vacancyId: id, prev: "none", next: "favorite" }, NOW);
    expect(readRecentActions(db, 50)).toHaveLength(1);
  });
});

describe("undoAction", () => {
  it("puts the previous status back and drops the chip", () => {
    const id = vacancy("1");
    applyStateCommand(db, { action: "status", id, status: "hidden" }, NOW);

    const chip = readRecentActions(db)[0];
    undoAction(db, chip.id, NOW);

    const state = db.prepare("SELECT status FROM vacancy_state WHERE vacancy_id = ?").get(id) as {
      status: string;
    };
    expect(state.status).toBe("none");
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("restores the employer and does not log the undo itself", () => {
    const id = vacancy("1", { unp: "300000000" });
    applyStateCommand(db, { action: "hide-employer", id }, NOW);
    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 1 });

    undoAction(db, readRecentActions(db)[0].id, NOW);

    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 0 });
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("hides the employer again when the undone action was restoring it", () => {
    const id = vacancy("1", { unp: "300000000" });
    applyStateCommand(db, { action: "hide-employer", id }, NOW);
    applyStateCommand(db, { action: "unhide-employer", unp: "300000000" }, NOW);

    undoAction(db, readRecentActions(db)[0].id, NOW);

    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 1 });
  });

  it("keeps the first chip when an employer is hidden twice", () => {
    const first = vacancy("1", { unp: "400000000" });
    const second = vacancy("2", { unp: "400000000" });
    applyStateCommand(db, { action: "hide-employer", id: first }, NOW);
    applyStateCommand(db, { action: "hide-employer", id: second }, new Date(NOW.getTime() + 1000));

    const chips = readRecentActions(db);
    expect(chips).toHaveLength(1);
    // The first press is what made the employer hidden; the second changed
    // nothing, so its chip must not replace the one that can really undo it.
    expect(chips[0].createdAt).toBe(NOW.toISOString());
    undoAction(db, chips[0].id, NOW);
    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 0 });
  });

  it("writes no chip when there was nothing to unhide", () => {
    applyStateCommand(db, { action: "unhide-employer", unp: "500000000" }, NOW);
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("refuses a chip that is not there", () => {
    expect(() => undoAction(db, 999, NOW)).toThrow(UndoNotFoundError);
  });

  it("keeps the note written after the mark when the mark is undone", () => {
    const id = vacancy("1");
    applyStateCommand(db, { action: "status", id, status: "favorite" }, NOW);
    applyStateCommand(db, { action: "note", id, note: "перезвонить" }, NOW);

    undoAction(db, readRecentActions(db)[0].id, NOW);

    const state = db
      .prepare("SELECT status, note FROM vacancy_state WHERE vacancy_id = ?")
      .get(id) as { status: string; note: string | null };
    expect(state).toEqual({ status: "none", note: "перезвонить" });
  });

  it("only logs what a command changes, never a note", () => {
    const id = vacancy("1");
    applyStateCommand(db, { action: "note", id, note: "перезвонить" }, NOW);
    expect(readRecentActions(db)).toHaveLength(0);
  });
});
