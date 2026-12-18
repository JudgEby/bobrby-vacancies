import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import { prepareVacancy } from "../core/domain/cards";
import { upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";
import { runRepositoryContractTests } from "./helpers/repository-contract";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const phoneImage = {
  kind: "phone" as const,
  operator: "velcom",
  src: `data: image/png;base64,${PNG_BASE64}`,
  base64: PNG_BASE64,
};

const emailLink = {
  kind: "email" as const,
  operator: null,
  src: "https://bobr.by/static/mail.png",
  base64: null,
};

runRepositoryContractTests("desktop repositories", () => {
  const test = createTestDatabase();
  return {
    repos: createDesktopRepositories(test.db),
    close: () => test.close(),
  };
});

describe("desktop adapter upsert parity", () => {
  const opened: TestDatabase[] = [];
  afterEach(() => {
    while (opened.length > 0) opened.pop()?.close();
  });

  function open(): Database.Database {
    const test = createTestDatabase();
    opened.push(test);
    return test.db;
  }

  it("writes the same rows through the adapter as the legacy upsert", async () => {
    const card = makeCard({ contacts: [phoneImage, emailLink, { ...phoneImage, operator: "mts" }] });
    const now = new Date("2026-12-10T12:00:00.000Z");
    const adapterDb = open();
    const legacyDb = open();

    const prepared = await prepareVacancy(card, async (input) =>
      createHash("sha256")
        .update(typeof input === "string" ? input : Buffer.from(input))
        .digest("hex"),
    );
    await createDesktopRepositories(adapterDb).vacancies.upsert(prepared, now);
    upsertVacancy(legacyDb, card, now);

    const vacancyColumns = `external_id, url, title, description_html, description_text,
      salary_raw, contact_name, company, company_url, unp, city, published_raw, published_at,
      is_vip, first_seen_at, last_seen_at, removed_at, content_hash`;
    expect(
      adapterDb.prepare(`SELECT ${vacancyColumns} FROM vacancies ORDER BY id`).all(),
    ).toEqual(legacyDb.prepare(`SELECT ${vacancyColumns} FROM vacancies ORDER BY id`).all());

    const contactColumns = `kind, position, operator, image_hash, value, value_raw, valid`;
    const contactsSql = `SELECT ${contactColumns} FROM vacancy_contacts ORDER BY kind, image_hash`;
    expect(adapterDb.prepare(contactsSql).all()).toEqual(legacyDb.prepare(contactsSql).all());

    const imagesSql = "SELECT image_hash, hex(bytes) AS bytes FROM contact_images ORDER BY image_hash";
    expect(adapterDb.prepare(imagesSql).all()).toEqual(legacyDb.prepare(imagesSql).all());
  });
});

describe("desktop adapter transaction safety", () => {
  it("keeps the original error when ROLLBACK itself fails", async () => {
    const test = createTestDatabase();
    try {
      const target = test.db;
      const wrapped = new Proxy(target, {
        get(object, property) {
          const value = Reflect.get(object, property, object);
          if (typeof value !== "function") return value;
          return (...args: unknown[]): unknown => {
            if (property === "exec" && args[0] === "ROLLBACK") {
              target.exec("ROLLBACK");
              throw new Error("rollback failed");
            }
            return (value as (...callArgs: unknown[]) => unknown).apply(target, args);
          };
        },
      }) as Database.Database;
      const repos = createDesktopRepositories(wrapped);
      const now = new Date("2026-12-10T12:00:00.000Z");

      await expect(
        repos.transaction(async (tx) => {
          await tx.settings.set("a", "1", now);
          throw new Error("original failure");
        }),
      ).rejects.toThrow("original failure");
      expect(await repos.settings.get("a")).toBeNull();
    } finally {
      test.close();
    }
  });
});
