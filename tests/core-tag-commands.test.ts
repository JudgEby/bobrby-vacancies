import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { applyTagCommand } from "../core/use-cases/tag-commands";
import { readRecentActions } from "../lib/action-log";
import {
  TagNameTakenError,
  TagNotFoundError,
  UnknownVacancyError,
  createTag,
  listTags,
  tagsForVacancies,
  upsertVacancy,
} from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let test: TestDatabase;
let repos: Repositories;

beforeEach(() => {
  test = createTestDatabase();
  repos = createDesktopRepositories(test.db);
});

afterEach(() => test.close());

describe("core tag commands", () => {
  it("creates a tag together with its first vacancy", async () => {
    const vacancyId = upsertVacancy(test.db, makeCard(), NOW).id;
    const tag = await applyTagCommand(repos, {
      action: "create",
      name: "Срочно",
      color: "rose",
      vacancyId,
    });
    expect(tagsForVacancies(test.db, [vacancyId]).get(vacancyId)).toEqual([tag]);
  });

  it("creates nothing when the vacancy is unknown", async () => {
    await expect(
      applyTagCommand(repos, { action: "create", name: "Срочно", color: "rose", vacancyId: 999 }),
    ).rejects.toThrow(UnknownVacancyError);
    expect(listTags(test.db)).toEqual([]);
  });

  it("passes repository refusals through", async () => {
    createTag(test.db, "Доставка", "green");
    await expect(
      applyTagCommand(repos, { action: "create", name: "доставка", color: "blue" }),
    ).rejects.toThrow(TagNameTakenError);
    await expect(
      applyTagCommand(repos, { action: "delete", id: 999 }),
    ).rejects.toThrow(TagNotFoundError);
  });

  it("deletes a tag with its links and one chip remembering them", async () => {
    const vacancyId = upsertVacancy(test.db, makeCard(), NOW).id;
    const tag = createTag(test.db, "Доставка", "green");
    await applyTagCommand(repos, { action: "create", name: "Склад", color: "ochre", vacancyId });
    await repos.tags.setVacancyTag(vacancyId, tag.id, true, NOW);
    await applyTagCommand(repos, { action: "delete", id: tag.id });
    expect(listTags(test.db).map((row) => row.name)).toEqual(["Склад"]);
    expect(readRecentActions(test.db)[0]).toMatchObject({ action: "tag-delete", title: "Доставка" });
  });
});
