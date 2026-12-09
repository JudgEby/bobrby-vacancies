import { readFileSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";

import { createEngine, OCR_ENGINE, prepareImage } from "../lib/ocr";
import { validateContact } from "../lib/ocr-validate";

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
