import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  TagNotFoundError,
  UnknownVacancyError,
  createTag,
  setVacancyTag,
  upsertVacancy,
} from "../lib/repository";
import {
  BULK_MAX_IDS,
  MissingEmployerError,
  NOTE_MAX_LENGTH,
  applyStateCommand,
  nextStatus,
  normaliseNote,
  parseStateCommand,
} from "../lib/state";
import { readRecentActions } from "../lib/action-log";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

describe("parseStateCommand", () => {
  it("accepts each of the four commands", () => {
    expect(parseStateCommand({ action: "status", id: 1, status: "favorite" })).toEqual({
      ok: true,
      command: { action: "status", id: 1, status: "favorite" },
    });
    expect(parseStateCommand({ action: "note", id: 1, note: "позвонить" })).toEqual({
      ok: true,
      command: { action: "note", id: 1, note: "позвонить" },
    });
    expect(parseStateCommand({ action: "hide-employer", id: 1 })).toEqual({
      ok: true,
      command: { action: "hide-employer", id: 1 },
    });
    expect(parseStateCommand({ action: "unhide-employer", unp: "100000000" })).toEqual({
      ok: true,
      command: { action: "unhide-employer", unp: "100000000" },
    });
  });

  it("rejects a body that is not an object", () => {
    for (const bad of [null, [], "status", 42]) {
      expect(parseStateCommand(bad).ok).toBe(false);
    }
  });

  it("rejects an unknown action, an extra field and a missing one", () => {
    expect(parseStateCommand({ action: "delete", id: 1 }).ok).toBe(false);
    expect(parseStateCommand({ action: "status", id: 1, status: "favorite", x: 1 }).ok).toBe(false);
    expect(parseStateCommand({ action: "status", id: 1 }).ok).toBe(false);
  });

  it("rejects an action named after an Object.prototype member", () => {
    for (const action of ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"]) {
      expect(parseStateCommand({ action, id: 1 }).ok).toBe(false);
    }
  });

  it("rejects a bad id, status or UNP", () => {
    expect(parseStateCommand({ action: "status", id: 0, status: "favorite" }).ok).toBe(false);
    expect(parseStateCommand({ action: "status", id: 1.5, status: "favorite" }).ok).toBe(false);
    expect(parseStateCommand({ action: "status", id: 1, status: "seen" }).ok).toBe(false);
    expect(parseStateCommand({ action: "unhide-employer", unp: "12345" }).ok).toBe(false);
    expect(parseStateCommand({ action: "unhide-employer", unp: "10000000a" }).ok).toBe(false);
  });

  it("trims a note, stores an empty one as null and enforces the limit", () => {
    expect(parseStateCommand({ action: "note", id: 1, note: "  позвонить  " })).toEqual({
      ok: true,
      command: { action: "note", id: 1, note: "позвонить" },
    });
    expect(parseStateCommand({ action: "note", id: 1, note: "   " })).toEqual({
      ok: true,
      command: { action: "note", id: 1, note: null },
    });
    expect(parseStateCommand({ action: "note", id: 1, note: null })).toEqual({
      ok: true,
      command: { action: "note", id: 1, note: null },
    });
    expect(parseStateCommand({ action: "note", id: 1, note: "x".repeat(NOTE_MAX_LENGTH) }).ok).toBe(
      true,
    );
    expect(
      parseStateCommand({ action: "note", id: 1, note: "x".repeat(NOTE_MAX_LENGTH + 1) }).ok,
    ).toBe(false);
    expect(parseStateCommand({ action: "note", id: 1, note: 5 }).ok).toBe(false);
  });

  it("turns the pressed status into the next mark", () => {
    expect(nextStatus("none", "favorite")).toBe("favorite");
    expect(nextStatus("favorite", "favorite")).toBe("none");
    expect(nextStatus("favorite", "responded")).toBe("responded");
    expect(nextStatus("responded", "favorite")).toBe("favorite");
  });

  it("normalises a note the same way on the server and in the card", () => {
    expect(normaliseNote("  позвонить  ")).toBe("позвонить");
    expect(normaliseNote("   ")).toBeNull();
    expect(normaliseNote("")).toBeNull();
    expect(normaliseNote("x".repeat(NOTE_MAX_LENGTH))).toBe("x".repeat(NOTE_MAX_LENGTH));
  });

  it("accepts a batch of ids", () => {
    expect(parseStateCommand({ action: "status-many", ids: [3, 1], status: "favorite" })).toEqual({
      ok: true,
      command: { action: "status-many", ids: [3, 1], status: "favorite" },
    });
  });

  it("rejects a batch that is empty, too large, repeated or not a list of ids", () => {
    expect(parseStateCommand({ action: "status-many", ids: [], status: "favorite" }).ok).toBe(false);
    const big = Array.from({ length: BULK_MAX_IDS + 1 }, (_, index) => index + 1);
    expect(parseStateCommand({ action: "status-many", ids: big, status: "favorite" }).ok).toBe(false);
    const widest = Array.from({ length: BULK_MAX_IDS }, (_, index) => index + 1);
    expect(parseStateCommand({ action: "status-many", ids: widest, status: "favorite" }).ok).toBe(true);
    expect(parseStateCommand({ action: "status-many", ids: [1, 1], status: "favorite" }).ok).toBe(
      false,
    );
    expect(parseStateCommand({ action: "status-many", ids: [1, 0], status: "favorite" }).ok).toBe(
      false,
    );
    expect(parseStateCommand({ action: "status-many", ids: [1, 1.5], status: "favorite" }).ok).toBe(
      false,
    );
    expect(parseStateCommand({ action: "status-many", ids: "1,2", status: "favorite" }).ok).toBe(
      false,
    );
    expect(parseStateCommand({ action: "status-many", ids: [1], status: "seen" }).ok).toBe(false);
    expect(
      parseStateCommand({ action: "status-many", ids: [1], status: "favorite", x: 1 }).ok,
    ).toBe(false);
    expect(parseStateCommand({ action: "status-many", ids: [1] }).ok).toBe(false);
  });
});

describe("applyStateCommand", () => {
  let test: TestDatabase;
  let db: Database.Database;
  let id: number;

  beforeEach(() => {
    test = createTestDatabase();
    db = test.db;
    id = upsertVacancy(db, makeCard()).id;
  });
  afterEach(() => test.close());

  function readState(): unknown {
    return db.prepare("SELECT status, note FROM vacancy_state WHERE vacancy_id = ?").get(id);
  }

  function employerRows(): unknown {
    return db.prepare("SELECT COUNT(*) AS c FROM employer_hidden").get();
  }

  it("sets and clears a status", () => {
    applyStateCommand(db, { action: "status", id, status: "favorite" });
    expect(readState()).toEqual({ status: "favorite", note: null });
    applyStateCommand(db, { action: "status", id, status: "none" });
    expect(readState()).toEqual({ status: "none", note: null });
  });

  it("saves and clears a note without touching the status", () => {
    applyStateCommand(db, { action: "status", id, status: "responded" });
    applyStateCommand(db, { action: "note", id, note: "обещали перезвонить" });
    expect(readState()).toEqual({ status: "responded", note: "обещали перезвонить" });
    applyStateCommand(db, { action: "note", id, note: null });
    expect(readState()).toEqual({ status: "responded", note: null });
  });

  it("hides the employer of the vacancy", () => {
    applyStateCommand(db, { action: "hide-employer", id });
    expect(db.prepare("SELECT unp, company FROM employer_hidden").all()).toEqual([
      { unp: "100000000", company: "ООО Тест" },
    ]);
  });

  it("refuses to hide an employer when the vacancy has no UNP", () => {
    const bare = upsertVacancy(db, makeCard({ externalId: "15_2", unp: null })).id;
    expect(() => applyStateCommand(db, { action: "hide-employer", id: bare })).toThrow(
      MissingEmployerError,
    );
    expect(employerRows()).toEqual({ c: 0 });
  });

  it("refuses a command for an unknown vacancy", () => {
    expect(() => applyStateCommand(db, { action: "status", id: 999, status: "favorite" })).toThrow(
      UnknownVacancyError,
    );
  });

  it("unhides an employer idempotently", () => {
    applyStateCommand(db, { action: "hide-employer", id });
    applyStateCommand(db, { action: "unhide-employer", unp: "100000000" });
    expect(employerRows()).toEqual({ c: 0 });
    applyStateCommand(db, { action: "unhide-employer", unp: "100000000" });
    expect(employerRows()).toEqual({ c: 0 });
  });

  function statusOf(vacancyId: number): string {
    const row = db.prepare("SELECT status FROM vacancy_state WHERE vacancy_id = ?").get(vacancyId) as
      | { status: string }
      | undefined;
    return row?.status ?? "none";
  }

  it("marks every card of a batch and leaves one chip", () => {
    const second = upsertVacancy(db, makeCard({ externalId: "15_2" })).id;
    const third = upsertVacancy(db, makeCard({ externalId: "15_3" })).id;

    applyStateCommand(db, { action: "status-many", ids: [id, second, third], status: "favorite" });

    expect(statusOf(id)).toBe("favorite");
    expect(statusOf(second)).toBe("favorite");
    expect(statusOf(third)).toBe("favorite");
    expect(readRecentActions(db)).toHaveLength(1);
  });

  it("writes nothing when one id of the batch is unknown", () => {
    expect(() =>
      applyStateCommand(db, { action: "status-many", ids: [id, 999], status: "favorite" }),
    ).toThrow(UnknownVacancyError);
    expect(statusOf(id)).toBe("none");
    expect(readRecentActions(db)).toHaveLength(0);
  });

  it("writes no chip when every card already carries the status", () => {
    applyStateCommand(db, { action: "status", id, status: "hidden" });
    applyStateCommand(db, { action: "status-many", ids: [id], status: "hidden" });
    expect(readRecentActions(db)).toHaveLength(1);
    expect(readRecentActions(db)[0].nextStatus).toBe("hidden");
  });

  it("touches no row when the batch changes nothing", () => {
    applyStateCommand(db, { action: "status-many", ids: [id], status: "none" }, new Date("2026-01-01T00:00:00Z"));
    expect(readState()).toBeUndefined();
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM vacancy_state").get(),
    ).toEqual({ c: 0 });
  });
});

describe("tag commands", () => {
  let test: TestDatabase;
  let db: Database.Database;
  let vacancyId: number;
  let tagId: number;

  beforeEach(() => {
    test = createTestDatabase();
    db = test.db;
    vacancyId = upsertVacancy(db, makeCard()).id;
    tagId = createTag(db, "Доставка", "green").id;
  });

  afterEach(() => test.close());

  it("accepts both, and nothing else", () => {
    expect(parseStateCommand({ action: "tag-add", id: 1, tagId: 2 })).toEqual({
      ok: true,
      command: { action: "tag-add", id: 1, tagId: 2 },
    });
    expect(parseStateCommand({ action: "tag-remove", id: 1, tagId: 2 }).ok).toBe(true);
    expect(parseStateCommand({ action: "tag-add", id: 1 }).ok).toBe(false);
    expect(parseStateCommand({ action: "tag-add", id: 1, tagId: 0 }).ok).toBe(false);
    expect(parseStateCommand({ action: "tag-add", id: 1, tagId: 1.5 }).ok).toBe(false);
    expect(parseStateCommand({ action: "tag-add", id: 1, tagId: 2, note: "x" }).ok).toBe(false);
  });

  it("attaches and detaches without leaving a chip", () => {
    applyStateCommand(db, { action: "tag-add", id: vacancyId, tagId });
    const linked = db
      .prepare("SELECT COUNT(*) AS count FROM vacancy_tags WHERE vacancy_id = ?")
      .get(vacancyId) as { count: number };
    expect(linked.count).toBe(1);
    expect(readRecentActions(db)).toEqual([]);

    applyStateCommand(db, { action: "tag-remove", id: vacancyId, tagId });
    const empty = db
      .prepare("SELECT COUNT(*) AS count FROM vacancy_tags WHERE vacancy_id = ?")
      .get(vacancyId) as { count: number };
    expect(empty.count).toBe(0);
    expect(readRecentActions(db)).toEqual([]);
  });

  it("refuses an unknown tag and an unknown vacancy", () => {
    expect(() => applyStateCommand(db, { action: "tag-add", id: vacancyId, tagId: 999 })).toThrow(
      TagNotFoundError,
    );
    expect(() => applyStateCommand(db, { action: "tag-add", id: 999, tagId })).toThrow(
      UnknownVacancyError,
    );
    expect(() => applyStateCommand(db, { action: "tag-remove", id: 999, tagId })).toThrow(
      UnknownVacancyError,
    );
  });

  it("detaching a tag that was never attached changes nothing", () => {
    setVacancyTag(db, vacancyId, tagId, false);
    expect(() => applyStateCommand(db, { action: "tag-remove", id: vacancyId, tagId })).not.toThrow();
  });
});
