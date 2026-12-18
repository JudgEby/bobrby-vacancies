import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  readRecentActions,
  recordAction,
  UndoNotFoundError,
} from "../lib/action-log";
import { undoAction } from "../core/use-cases/undo";
import { chipLabel, undoErrorMessage } from "../lib/action-label";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { applyStateCommand } from "../lib/state";
import {
  TagNameTakenError,
  createTag,
  listTags,
  setVacancyState,
  setVacancyTag,
  tagsForVacancies,
  upsertVacancy,
} from "../lib/repository";
import { applyTagCommand } from "../lib/tag-commands";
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

describe("undoErrorMessage", () => {
  it("says what a refused undo means", () => {
    expect(undoErrorMessage(404)).toContain("уже отменено");
    expect(undoErrorMessage(409)).toContain("таким именем уже есть");
    expect(undoErrorMessage(500)).toContain("Попробуйте ещё раз");
  });
});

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

  it("names a batch by the status it set, with one wording for clearing", () => {
    expect(chipLabel({ action: "status-batch", nextStatus: "favorite" })).toBe("В избранное");
    expect(chipLabel({ action: "status-batch", nextStatus: "responded" })).toBe("Ответил");
    expect(chipLabel({ action: "status-batch", nextStatus: "hidden" })).toBe("Не интересно");
    expect(chipLabel({ action: "status-batch", nextStatus: "none" })).toBe("Снял отметку");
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
  it("puts the previous status back and drops the chip", async () => {
    const id = vacancy("1");
    await applyStateCommand(repos, { action: "status", id, status: "hidden" }, NOW);

    const chip = readRecentActions(db)[0];
    await undoAction(repos, chip.id, NOW);

    const state = db.prepare("SELECT status FROM vacancy_state WHERE vacancy_id = ?").get(id) as {
      status: string;
    };
    expect(state.status).toBe("none");
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("restores the employer and does not log the undo itself", async () => {
    const id = vacancy("1", { unp: "300000000" });
    await applyStateCommand(repos, { action: "hide-employer", id }, NOW);
    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 1 });

    await undoAction(repos, readRecentActions(db)[0].id, NOW);

    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 0 });
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("hides the employer again when the undone action was restoring it", async () => {
    const id = vacancy("1", { unp: "300000000" });
    await applyStateCommand(repos, { action: "hide-employer", id }, NOW);
    await applyStateCommand(repos, { action: "unhide-employer", unp: "300000000" }, NOW);

    await undoAction(repos, readRecentActions(db)[0].id, NOW);

    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 1 });
  });

  it("keeps the first chip when an employer is hidden twice", async () => {
    const first = vacancy("1", { unp: "400000000" });
    const second = vacancy("2", { unp: "400000000" });
    await applyStateCommand(repos, { action: "hide-employer", id: first }, NOW);
    await applyStateCommand(repos, { action: "hide-employer", id: second }, new Date(NOW.getTime() + 1000));

    const chips = readRecentActions(db);
    expect(chips).toHaveLength(1);
    // The first press is what made the employer hidden; the second changed
    // nothing, so its chip must not replace the one that can really undo it.
    expect(chips[0].createdAt).toBe(NOW.toISOString());
    await undoAction(repos, chips[0].id, NOW);
    expect(db.prepare("SELECT COUNT(*) AS n FROM employer_hidden").get()).toEqual({ n: 0 });
  });

  it("writes no chip when there was nothing to unhide", async () => {
    await applyStateCommand(repos, { action: "unhide-employer", unp: "500000000" }, NOW);
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("refuses a chip that is not there", async () => {
    await expect(undoAction(repos, 999, NOW)).rejects.toThrow(UndoNotFoundError);
  });

  it("keeps the note written after the mark when the mark is undone", async () => {
    const id = vacancy("1");
    await applyStateCommand(repos, { action: "status", id, status: "favorite" }, NOW);
    await applyStateCommand(repos, { action: "note", id, note: "перезвонить" }, NOW);

    await undoAction(repos, readRecentActions(db)[0].id, NOW);

    const state = db
      .prepare("SELECT status, note FROM vacancy_state WHERE vacancy_id = ?")
      .get(id) as { status: string; note: string | null };
    expect(state).toEqual({ status: "none", note: "перезвонить" });
  });

  it("only logs what a command changes, never a note", async () => {
    const id = vacancy("1");
    await applyStateCommand(repos, { action: "note", id, note: "перезвонить" }, NOW);
    expect(readRecentActions(db)).toHaveLength(0);
  });
});

function statusOf(id: number): string {
  const row = db.prepare("SELECT status FROM vacancy_state WHERE vacancy_id = ?").get(id) as
    | { status: string }
    | undefined;
  return row?.status ?? "none";
}

describe("a batch chip", () => {
  it("writes one chip for the whole batch and replaces the single chips it touches", () => {
    const first = vacancy("1");
    const second = vacancy("2");
    recordAction(db, { action: "status", vacancyId: first, prev: "none", next: "responded" }, NOW);

    recordAction(
      db,
      {
        action: "status-batch",
        status: "hidden",
        entries: [
          { vacancyId: first, prev: "responded" },
          { vacancyId: second, prev: "favorite" },
        ],
      },
      NOW,
    );

    const chips = readRecentActions(db);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({
      action: "status-batch",
      title: "2 вакансии",
      nextStatus: "hidden",
    });
  });

  it("names one card in the singular", () => {
    const only = vacancy("1");
    recordAction(
      db,
      { action: "status-batch", status: "favorite", entries: [{ vacancyId: only, prev: "none" }] },
      NOW,
    );
    expect(readRecentActions(db)[0].title).toBe("1 вакансия");
  });

  it("puts every card back to its own previous status", async () => {
    const first = vacancy("1");
    const second = vacancy("2");
    setVacancyState(db, first, { status: "hidden" }, NOW);
    setVacancyState(db, second, { status: "hidden" }, NOW);
    recordAction(
      db,
      {
        action: "status-batch",
        status: "hidden",
        entries: [
          { vacancyId: first, prev: "responded" },
          { vacancyId: second, prev: "favorite" },
        ],
      },
      NOW,
    );

    await undoAction(repos, readRecentActions(db)[0].id, NOW);

    expect(statusOf(first)).toBe("responded");
    expect(statusOf(second)).toBe("favorite");
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("leaves a card alone when it was marked again after the batch", async () => {
    const first = vacancy("1");
    const second = vacancy("2");
    setVacancyState(db, first, { status: "hidden" }, NOW);
    setVacancyState(db, second, { status: "hidden" }, NOW);
    recordAction(
      db,
      {
        action: "status-batch",
        status: "hidden",
        entries: [
          { vacancyId: first, prev: "none" },
          { vacancyId: second, prev: "favorite" },
        ],
      },
      NOW,
    );
    // The owner changed their mind about the second card only.
    setVacancyState(db, second, { status: "responded" }, new Date(NOW.getTime() + 1000));

    await undoAction(repos, readRecentActions(db)[0].id, NOW);

    expect(statusOf(first)).toBe("none");
    expect(statusOf(second)).toBe("responded");
  });

  it("survives a card the batch remembers but the database no longer holds", async () => {
    const first = vacancy("1");
    setVacancyState(db, first, { status: "hidden" }, NOW);
    recordAction(
      db,
      {
        action: "status-batch",
        status: "hidden",
        entries: [
          { vacancyId: first, prev: "none" },
          { vacancyId: 999, prev: "none" },
        ],
      },
      NOW,
    );

    await expect(undoAction(repos, readRecentActions(db)[0].id, NOW)).resolves.toBeUndefined();
    expect(statusOf(first)).toBe("none");
  });
});

describe("a deleted tag", () => {
  it("names the chip after the tag", () => {
    expect(
      chipLabel({ action: "tag-delete", title: "Доставка" }),
    ).toBe("Удалил тэг · Доставка");
  });

  it("records one chip for the tag itself, not for a vacancy", async () => {
    const first = vacancy("15_1");
    const tag = createTag(db, "Доставка", "green");
    setVacancyTag(db, first, tag.id, true);

    await applyTagCommand(repos, { action: "delete", id: tag.id });

    const chips = readRecentActions(db);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ action: "tag-delete", title: "Доставка" });
    expect(listTags(db)).toEqual([]);
    expect(tagsForVacancies(db, [first]).get(first) ?? []).toEqual([]);
  });

  it("restores the tag with its colour and every vacancy that still exists", async () => {
    const first = vacancy("15_1");
    const second = vacancy("15_2");
    const tag = createTag(db, "Доставка", "green");
    setVacancyTag(db, first, tag.id, true);
    setVacancyTag(db, second, tag.id, true);
    await applyTagCommand(repos, { action: "delete", id: tag.id });

    db.prepare("DELETE FROM vacancies WHERE id = ?").run(second);
    await undoAction(repos, readRecentActions(db)[0].id);

    expect(listTags(db)).toEqual([{ ...tag, count: 1 }]);
    expect(tagsForVacancies(db, [first]).get(first)?.map((entry) => entry.name)).toEqual([
      "Доставка",
    ]);
    expect(readRecentActions(db)).toEqual([]);
  });

  it("refuses to restore when the name was taken again, and keeps the chip", async () => {
    const tag = createTag(db, "Доставка", "green");
    await applyTagCommand(repos, { action: "delete", id: tag.id });
    createTag(db, "доставка", "blue");

    await expect(undoAction(repos, readRecentActions(db)[0].id)).rejects.toThrow(TagNameTakenError);
    expect(readRecentActions(db)).toHaveLength(1);
  });

  it("keeps one chip per tag and replaces an older one", () => {
    const tag = createTag(db, "Доставка", "green");
    recordAction(db, { action: "tag-delete", tag, vacancyIds: [1] });
    recordAction(db, { action: "tag-delete", tag, vacancyIds: [1, 2] });
    expect(readRecentActions(db)).toHaveLength(1);
  });
});
