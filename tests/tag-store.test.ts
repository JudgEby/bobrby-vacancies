import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";

import {
  TagNameTakenError,
  TagNotFoundError,
  countTagsInTab,
  createTag,
  deleteTag,
  listTags,
  setVacancyState,
  setVacancyTag,
  tagsForVacancies,
  updateTag,
  upsertVacancy,
} from "../lib/repository";

import { makeCard } from "./helpers/card";
import { createTestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-14T10:00:00.000Z");

let db: Database.Database;
let close: () => void;

beforeEach(() => {
  ({ db, close } = createTestDatabase());
});

afterEach(() => {
  close();
});

function addVacancy(externalId = "15_1000001", overrides = {}): number {
  return upsertVacancy(db, makeCard({ externalId, ...overrides }), NOW).id;
}

describe("the dictionary", () => {
  it("creates a tag and lists it with its vacancy count", () => {
    const tag = createTag(db, "  Доставка ", "green");
    expect(tag).toMatchObject({ name: "Доставка", color: "green" });
    expect(listTags(db)).toEqual([{ ...tag, count: 0 }]);
  });

  it("refuses a duplicate name that differs by case or ё", () => {
    createTag(db, "Доставка", "green");
    expect(() => createTag(db, "доставкА", "blue")).toThrow(TagNameTakenError);
    createTag(db, "Ещё", "teal");
    expect(() => createTag(db, "еще", "blue")).toThrow(TagNameTakenError);
  });

  it("renames and recolours in place, allowing its own case change", () => {
    const tag = createTag(db, "доставка", "green");
    expect(updateTag(db, tag.id, "Доставка", "blue")).toEqual({
      id: tag.id,
      name: "Доставка",
      color: "blue",
    });
    expect(() => updateTag(db, 999, "Склад", "grey")).toThrow(TagNotFoundError);
  });

  it("refuses to rename a tag onto another tag's name", () => {
    createTag(db, "Доставка", "green");
    const other = createTag(db, "Склад", "ochre");
    expect(() => updateTag(db, other.id, "доставка", "ochre")).toThrow(TagNameTakenError);
  });

  it("counts every vacancy carrying the tag, hidden ones included", () => {
    const tag = createTag(db, "Склад", "ochre");
    const first = addVacancy("15_1");
    const second = addVacancy("15_2");
    setVacancyState(db, second, { status: "hidden" }, NOW);
    setVacancyTag(db, first, tag.id, true);
    setVacancyTag(db, second, tag.id, true);
    expect(listTags(db)[0].count).toBe(2);
  });

  it("retires a deleted tag's id", () => {
    const first = createTag(db, "Первый", "green");
    deleteTag(db, first.id);
    expect(createTag(db, "Второй", "blue").id).not.toBe(first.id);
  });
});

describe("links between a tag and a vacancy", () => {
  it("attaches and detaches a tag on a vacancy, idempotently", () => {
    const tag = createTag(db, "Склад", "ochre");
    const vacancy = addVacancy();
    setVacancyTag(db, vacancy, tag.id, true);
    setVacancyTag(db, vacancy, tag.id, true);
    expect(tagsForVacancies(db, [vacancy]).get(vacancy)?.map((item) => item.name)).toEqual([
      "Склад",
    ]);
    setVacancyTag(db, vacancy, tag.id, false);
    setVacancyTag(db, vacancy, tag.id, false);
    expect(tagsForVacancies(db, [vacancy]).get(vacancy) ?? []).toEqual([]);
  });

  it("sorts a vacancy's tags alphabetically and groups by vacancy", () => {
    const first = addVacancy("15_1");
    const second = addVacancy("15_2");
    const warehouse = createTag(db, "Склад", "ochre");
    const delivery = createTag(db, "Доставка", "green");
    const urgent = createTag(db, "Срочно", "rose");
    setVacancyTag(db, first, warehouse.id, true);
    setVacancyTag(db, first, delivery.id, true);
    setVacancyTag(db, second, urgent.id, true);

    const grouped = tagsForVacancies(db, [first, second]);
    expect(grouped.get(first)?.map((tag) => tag.name)).toEqual(["Доставка", "Склад"]);
    expect(grouped.get(second)?.map((tag) => tag.name)).toEqual(["Срочно"]);
    expect(grouped.get(42)).toBeUndefined();
  });

  it("answers an empty map for an empty request", () => {
    expect(tagsForVacancies(db, []).size).toBe(0);
  });

  it("deletes a tag and its links, and names nothing else", () => {
    const tag = createTag(db, "Срочно", "rose");
    const vacancy = addVacancy();
    setVacancyTag(db, vacancy, tag.id, true);
    expect(deleteTag(db, tag.id)).toEqual({ id: tag.id, name: "Срочно", color: "rose" });
    expect(listTags(db)).toEqual([]);
    expect(tagsForVacancies(db, [vacancy]).get(vacancy) ?? []).toEqual([]);
    expect(() => deleteTag(db, tag.id)).toThrow(TagNotFoundError);
  });

  it("keeps the tags of one vacancy when another vacancy goes away", () => {
    const first = addVacancy("15_1");
    const second = addVacancy("15_2");
    const tag = createTag(db, "Склад", "ochre");
    setVacancyTag(db, first, tag.id, true);
    setVacancyTag(db, second, tag.id, true);
    db.prepare("DELETE FROM vacancies WHERE id = ?").run(second);
    expect(tagsForVacancies(db, [first]).get(first)?.map((item) => item.name)).toEqual(["Склад"]);
    expect(listTags(db)[0].count).toBe(1);
  });
});

describe("the bar's numbers", () => {
  it("lists the tab's tags with counts and drops a tag no vacancy of the tab uses", () => {
    const visible = addVacancy("15_1");
    const hidden = addVacancy("15_2");
    setVacancyState(db, hidden, { status: "hidden" }, NOW);
    const warehouse = createTag(db, "Склад", "ochre");
    const urgent = createTag(db, "Срочно", "rose");
    setVacancyTag(db, visible, warehouse.id, true);
    setVacancyTag(db, hidden, urgent.id, true);

    expect(countTagsInTab(db, "all", NOW).map((tag) => [tag.name, tag.count])).toEqual([
      ["Склад", 1],
    ]);
    expect(countTagsInTab(db, "hidden", NOW).map((tag) => [tag.name, tag.count])).toEqual([
      ["Срочно", 1],
    ]);
  });

  it("counts two cards carrying the same tag once each", () => {
    const first = addVacancy("15_1");
    const second = addVacancy("15_2");
    const tag = createTag(db, "Склад", "ochre");
    setVacancyTag(db, first, tag.id, true);
    setVacancyTag(db, second, tag.id, true);
    expect(countTagsInTab(db, "all", NOW)).toEqual([{ ...tag, count: 2 }]);
  });
});
