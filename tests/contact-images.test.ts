import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readContactImages, upsertVacancy } from "../lib/repository";
import { imageHashOf } from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

/** A real 1×1 PNG, so the bytes travel through the same path the site uses. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const phoneImage = {
  kind: "phone" as const,
  operator: "velcom",
  src: `data: image/png;base64,${PNG_BASE64}`,
  base64: PNG_BASE64,
};

/** The site ships contacts as PNGs; a plain URL is the shape the parser must not store. */
const emailLink = {
  kind: "email" as const,
  operator: null,
  src: "https://bobr.by/static/mail.png",
  base64: null,
};

let test: TestDatabase;
let db: Database.Database;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
});

afterEach(() => test.close());

function imageRowCount(): number {
  const row = db.prepare("SELECT COUNT(*) AS count FROM contact_images").get() as {
    count: number;
  };
  return row.count;
}

describe("contact images", () => {
  it("stores the PNG bytes of a data-URI contact image", () => {
    upsertVacancy(db, makeCard({ contacts: [phoneImage, emailLink] }));

    expect(imageRowCount()).toBe(1);
    const row = db
      .prepare("SELECT bytes FROM contact_images WHERE image_hash = ?")
      .get(imageHashOf(phoneImage)) as { bytes: Buffer };
    expect(Buffer.compare(row.bytes, Buffer.from(PNG_BASE64, "base64"))).toBe(0);
  });

  it("does not write a row for a contact that is a plain URL", () => {
    upsertVacancy(db, makeCard({ contacts: [emailLink] }));
    expect(imageRowCount()).toBe(0);
  });

  it("writes the bytes once, however many crawls see the image", () => {
    upsertVacancy(db, makeCard({ contacts: [phoneImage] }));
    upsertVacancy(db, makeCard({ contacts: [phoneImage] }));
    expect(imageRowCount()).toBe(1);
  });

  it("returns the payload of every known hash and nothing for an unknown one", () => {
    upsertVacancy(db, makeCard({ contacts: [phoneImage] }));

    const known = readContactImages(db, [imageHashOf(phoneImage), "no-such-hash"]);
    expect(known.get(imageHashOf(phoneImage))).toBe(PNG_BASE64);
    expect(known.has("no-such-hash")).toBe(false);
  });

  it("asks the database nothing for an empty list", () => {
    expect(readContactImages(db, []).size).toBe(0);
  });
});
