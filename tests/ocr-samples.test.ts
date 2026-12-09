import { readFileSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";

import { createEngine, OCR_ENGINE, prepareImage, runOcrPass } from "../lib/ocr";
import { validateContact } from "../lib/ocr-validate";
import { imageHashOf, upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase } from "./helpers/database";

interface Sample {
  file: string;
  kind: "phone" | "email";
  expected: string;
  width: number;
  height: number;
}

const DIR = join(__dirname, "fixtures", "ocr-samples");
const samples: Sample[] = JSON.parse(readFileSync(join(DIR, "samples.json"), "utf8"));

describe("prepareImage", () => {
  it("upscales a contact image four times and greys it", async () => {
    const source = readFileSync(join(DIR, "phone-01.png"));
    const prepared = await prepareImage(source);
    const meta = await sharp(prepared).metadata();
    expect([meta.width, meta.height]).toEqual([140 * 4, 28 * 4]);
    expect(meta.channels).toBeLessThanOrEqual(2);
  });
});

describe("recognise", () => {
  const engine = createEngine();

  afterAll(async () => {
    await engine.close();
  });

  it("names the engine version used as the cache key", () => {
    expect(OCR_ENGINE).toMatch(/^tesseract\.js@\d+/);
    expect(OCR_ENGINE).toContain("best_int");
  });

  it.each(samples.map((sample) => [sample.file, sample] as const))(
    "reads %s correctly",
    async (_file, sample) => {
      const text = await engine.recognise(readFileSync(join(DIR, sample.file)), sample.kind);
      expect(validateContact(sample.kind, text).value).toBe(sample.expected);
    },
    30_000,
  );
});

describe("runOcrPass without an injected engine", () => {
  it("starts the real engine and fills the contact", async () => {
    const test = createTestDatabase();
    try {
      const bytes = readFileSync(join(DIR, "phone-01.png"));
      const contact = {
        kind: "phone" as const,
        operator: null,
        src: `data: image/png;base64,${bytes.toString("base64")}`,
        base64: bytes.toString("base64"),
      };
      upsertVacancy(test.db, makeCard({ contacts: [contact] }));

      const result = await runOcrPass(test.db, {
        images: new Map([[imageHashOf(contact), bytes]]),
      });

      expect(result).toMatchObject({ done: 1, total: 1, failed: 0, error: null });
      const row = test.db
        .prepare("SELECT value, valid FROM vacancy_contacts")
        .get() as { value: string; valid: number };
      expect(row).toEqual({ value: "+375296319585", valid: 1 });
    } finally {
      test.close();
    }
  }, 60_000);
});
