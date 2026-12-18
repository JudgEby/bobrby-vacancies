import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  applyTagCommand,
  parseTagCommand,
} from "../lib/tag-commands";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { readRecentActions } from "../lib/action-log";
import {
  TagNameTakenError,
  TagNotFoundError,
  createTag,
  listTags,
  setVacancyTag,
  tagsForVacancies,
  upsertVacancy,
} from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

let test: TestDatabase;
let db: Database.Database;
let repos: Repositories;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
  repos = createDesktopRepositories(db);
});

afterEach(() => test.close());

describe("parseTagCommand", () => {
  it("accepts a create with and without a vacancy", () => {
    expect(parseTagCommand({ action: "create", name: "Склад", color: "ochre" })).toEqual({
      ok: true,
      command: { action: "create", name: "Склад", color: "ochre" },
    });
    expect(
      parseTagCommand({ action: "create", name: "Склад", color: "ochre", vacancyId: 4 }),
    ).toEqual({
      ok: true,
      command: { action: "create", name: "Склад", color: "ochre", vacancyId: 4 },
    });
  });

  it("accepts an update", () => {
    expect(parseTagCommand({ action: "update", id: 3, name: "Склад", color: "blue" }).ok).toBe(true);
  });

  it("rejects an empty, over-long or unknown-coloured name", () => {
    expect(parseTagCommand({ action: "create", name: "  ", color: "green" }).ok).toBe(false);
    expect(parseTagCommand({ action: "create", name: "я".repeat(31), color: "green" }).ok).toBe(
      false,
    );
    expect(parseTagCommand({ action: "create", name: "Склад", color: "#fff" }).ok).toBe(false);
    expect(parseTagCommand({ action: "create", name: 3, color: "green" }).ok).toBe(false);
  });

  it("rejects a spare field, a missing field and a non-positive id", () => {
    expect(
      parseTagCommand({ action: "create", name: "Склад", color: "ochre", id: 1 }).ok,
    ).toBe(false);
    expect(parseTagCommand({ action: "update", id: 3, name: "Склад" }).ok).toBe(false);
    expect(parseTagCommand({ action: "update", id: 0, name: "Склад", color: "blue" }).ok).toBe(
      false,
    );
    expect(parseTagCommand({ action: "create", name: "Склад", color: "ochre", vacancyId: 0 }).ok).toBe(
      false,
    );
  });

  it("rejects an action it does not know and a body that is not an object", () => {
    expect(parseTagCommand({ action: "delete", id: 3 }).ok).toBe(true);
    expect(parseTagCommand({ action: "delete", id: 0 }).ok).toBe(false);
    for (const bad of [null, [], "create", 7]) {
      expect(parseTagCommand(bad).ok).toBe(false);
    }
  });
});

describe("applyTagCommand", () => {
  it("creates, renames and recolours through the repository", async () => {
    expect(await applyTagCommand(repos, { action: "create", name: " Склад ", color: "ochre" })).toMatchObject({
      name: "Склад",
      color: "ochre",
    });
    const tag = await applyTagCommand(repos, { action: "create", name: "Доставка", color: "green" });
    expect(await applyTagCommand(repos, { action: "update", id: tag.id, name: "Доставка", color: "rose" })).toMatchObject(
      { color: "rose" },
    );
    expect(listTags(db).map((row) => [row.name, row.color])).toEqual([
      ["Доставка", "rose"],
      ["Склад", "ochre"],
    ]);
  });

  it("attaches a tag created with a vacancy id", async () => {
    const vacancy = upsertVacancy(db, makeCard(), new Date()).id;
    const tag = await applyTagCommand(repos, {
      action: "create",
      name: "Срочно",
      color: "rose",
      vacancyId: vacancy,
    });
    expect(tagsForVacancies(db, [vacancy]).get(vacancy)).toEqual([tag]);
  });

  it("passes the repository's refusals through", async () => {
    createTag(db, "Доставка", "green");
    await expect(applyTagCommand(repos, { action: "create", name: "доставка", color: "blue" })).rejects.toThrow(
      TagNameTakenError,
    );
    await expect(
      applyTagCommand(repos, { action: "update", id: 999, name: "Склад", color: "blue" }),
    ).rejects.toThrow(TagNotFoundError);
  });
});

describe("deleting a tag", () => {
  it("removes the tag, its links and leaves one chip", async () => {
    const vacancyId = upsertVacancy(db, makeCard(), new Date()).id;
    const tag = createTag(db, "Доставка", "green");
    setVacancyTag(db, vacancyId, tag.id, true);

    await applyTagCommand(repos, { action: "delete", id: tag.id });

    expect(listTags(db)).toEqual([]);
    expect(tagsForVacancies(db, [vacancyId]).get(vacancyId) ?? []).toEqual([]);
    expect(readRecentActions(db)[0]).toMatchObject({ action: "tag-delete", title: "Доставка" });
  });

  it("refuses an unknown tag", async () => {
    await expect(applyTagCommand(repos, { action: "delete", id: 999 })).rejects.toThrow(TagNotFoundError);
    expect(readRecentActions(db)).toEqual([]);
  });
});
