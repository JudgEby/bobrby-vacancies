import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { buildDetailPage, parseVacancyId } from "../core/use-cases/detail-page";
import { setVacancyState, upsertVacancy } from "../lib/repository";
import { makeCard, twoPhones } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-09T16:00:00.000Z");

/** A real 1×1 PNG, the shape a contact image arrives in. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PHONE_IMAGE = {
  kind: "phone" as const,
  operator: "velcom",
  src: `data: image/png;base64,${PNG_BASE64}`,
  base64: PNG_BASE64,
};

let test: TestDatabase;
let db: Database.Database;
let knownId: number;
let repos: Repositories;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
  repos = createDesktopRepositories(db);
  knownId = upsertVacancy(
    db,
    makeCard({ title: "Продавец", contacts: [PHONE_IMAGE] }),
    new Date("2026-12-01T00:00:00.000Z"),
  ).id;
});

afterEach(() => test.close());

describe("parseVacancyId", () => {
  it("accepts a positive whole number", async () => {
    expect(parseVacancyId("412")).toBe(412);
  });

  it("rejects everything that is not a positive whole number", async () => {
    for (const raw of ["abc", "", " 12", "12 ", "-1", "0", "12.5", "1e3", "0x10", "١٢"]) {
      expect(parseVacancyId(raw)).toBeNull();
    }
  });
});

describe("buildDetailPage", () => {
  it("returns the vacancy with its full description", async () => {
    const page = await buildDetailPage(repos, String(knownId), NOW);
    expect(page?.vacancy.title).toBe("Продавец");
    expect(page?.vacancy.descriptionHtml).toContain("Работа в магазине");
  });

  it("gives each contact its stored image as a data URL", async () => {
    const page = await buildDetailPage(repos, String(knownId), NOW);
    expect(page?.contacts).toHaveLength(1);
    expect(page?.contacts[0].imageUrl).toBe(`data:image/png;base64,${PNG_BASE64}`);
  });

  it("leaves the image empty for a contact whose bytes were never stored", async () => {
    const legacy = upsertVacancy(db, makeCard({ externalId: "15_legacy" })).id;
    db.prepare(
      `INSERT INTO vacancy_contacts
         (vacancy_id, kind, position, operator, image_hash, value, value_raw, valid)
       VALUES (?, 'phone', 0, NULL, 'old-hash', '+375291111111', '+375291111111', 1)`,
    ).run(legacy);

    const page = await buildDetailPage(repos, String(legacy), NOW);
    expect(page?.contacts[0].value).toBe("+375291111111");
    expect(page?.contacts[0].imageUrl).toBeNull();
  });

  it("returns every phone of a card with several", async () => {
    const many = upsertVacancy(db, makeCard({ externalId: "15_many", contacts: twoPhones })).id;
    expect((await buildDetailPage(repos, String(many), NOW))?.contacts).toHaveLength(2);
  });

  it("returns null for an id that is not a number and for an unknown one", async () => {
    expect(await buildDetailPage(repos, "abc", NOW)).toBeNull();
    expect(await buildDetailPage(repos, "999999", NOW)).toBeNull();
  });

  it("returns an archived vacancy with its owner data", async () => {
    setVacancyState(db, knownId, { status: "responded", note: "перезвонили" });
    db.prepare("UPDATE vacancies SET removed_at = ? WHERE id = ?").run(
      "2026-12-05T00:00:00.000Z",
      knownId,
    );

    const page = await buildDetailPage(repos, String(knownId), NOW);
    expect(page?.vacancy.removedAt).toBe("2026-12-05T00:00:00.000Z");
    expect(page?.vacancy.status).toBe("responded");
    expect(page?.vacancy.note).toBe("перезвонили");
  });
});
