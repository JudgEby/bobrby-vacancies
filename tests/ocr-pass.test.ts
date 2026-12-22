import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import { OCR_ENGINE, runOcrPass, type OcrEngine } from "../lib/ocr";
import type { ContactKind } from "../lib/ocr-validate";
import { imageHashOf, upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

let test: TestDatabase;
let db: Database.Database;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
});

afterEach(() => test.close());

/** A phone image whose payload differs per label. */
function phoneImage(label: string): { base64: string; src: string; kind: "phone"; operator: null } {
  return { kind: "phone", operator: null, src: `data: image/png;base64,${label}`, base64: label };
}

function seed(contacts: ReturnType<typeof phoneImage>[], externalId = "15_1"): void {
  upsertVacancy(db, makeCard({ externalId, contacts }));
}

/** A fake engine that answers with a fixed text and counts its calls. */
function fakeEngine(text: string): OcrEngine & { calls: Array<{ hashKind: ContactKind }> } {
  const calls: Array<{ hashKind: ContactKind }> = [];
  return {
    calls,
    async recognise(_bytes: Buffer, kind: ContactKind): Promise<string> {
      calls.push({ hashKind: kind });
      return text;
    },
    async close(): Promise<void> {},
  };
}

function imagesOf(...labels: string[]): Map<string, Buffer> {
  return new Map(labels.map((label) => [imageHashOf(phoneImage(label)), Buffer.from(label)]));
}

function contactRows(): Array<{ value: string | null; valueRaw: string | null; valid: number }> {
  return db
    .prepare("SELECT value, value_raw AS valueRaw, valid FROM vacancy_contacts ORDER BY id")
    .all() as Array<{ value: string | null; valueRaw: string | null; valid: number }>;
}

describe("runOcrPass", () => {
  it("recognises a contact that has no cache entry and fills its text", async () => {
    seed([phoneImage("AAA")]);
    const engine = fakeEngine("+375 29 6319585");

    const result = await runOcrPass(db, { images: imagesOf("AAA"), engine });

    expect(result).toMatchObject({ done: 1, total: 1, failed: 0, error: null });
    expect(contactRows()[0]).toEqual({ value: "+375296319585", valueRaw: "+375 29 6319585", valid: 1 });
  });

  it("does not call the engine twice for the same image", async () => {
    seed([phoneImage("AAA")]);
    const engine = fakeEngine("+375 29 6319585");

    await runOcrPass(db, { images: imagesOf("AAA"), engine });
    const second = await runOcrPass(db, { images: imagesOf("AAA"), engine });

    expect(second).toMatchObject({ done: 0, total: 0 });
    expect(engine.calls).toHaveLength(1);
  });

  it("keeps an invalid result as raw text and stops retrying after three attempts", async () => {
    seed([phoneImage("AAA")]);
    const engine = fakeEngine("+375 2g 6?19585");

    for (let pass = 0; pass < 4; pass += 1) {
      await runOcrPass(db, { images: imagesOf("AAA"), engine });
    }

    expect(engine.calls).toHaveLength(3);
    expect(contactRows()[0]).toEqual({ value: null, valueRaw: "+375 2g 6?19585", valid: 0 });
  });

  it("recognises one image once even when two vacancies carry it", async () => {
    seed([phoneImage("AAA")]);
    seed([phoneImage("AAA")], "15_2");
    const engine = fakeEngine("+375 29 6319585");

    await runOcrPass(db, { images: imagesOf("AAA"), engine });

    expect(engine.calls).toHaveLength(1);
    expect(contactRows().map((row) => row.value)).toEqual(["+375296319585", "+375296319585"]);
  });

  it("fills a new vacancy from the cache without calling the engine", async () => {
    seed([phoneImage("AAA")]);
    const engine = fakeEngine("+375 29 6319585");
    await runOcrPass(db, { images: imagesOf("AAA"), engine });

    seed([phoneImage("AAA")], "15_2");
    const second = await runOcrPass(db, { images: imagesOf("AAA"), engine });

    expect(second).toMatchObject({ done: 0, total: 0 });
    expect(engine.calls).toHaveLength(1);
    expect(contactRows()[1].value).toBe("+375296319585");
  });

  it("re-reads an invalid contact when the engine version changes", async () => {
    seed([phoneImage("AAA")]);
    const first = fakeEngine("+375 2g 6?19585");
    await runOcrPass(db, { images: imagesOf("AAA"), engine: first });
    expect(contactRows()[0]).toEqual({ value: null, valueRaw: "+375 2g 6?19585", valid: 0 });

    const other = fakeEngine("+375 29 6319586");
    const second = await runOcrPass(db, { images: imagesOf("AAA"), engine: other, engineVersion: `${OCR_ENGINE}+v2` });

    expect(second).toMatchObject({ done: 1, total: 1 });
    expect(other.calls).toHaveLength(1);
    expect(contactRows()[0].value).toBe("+375296319586");
  });

  it("does not give the engine an image whose contact already carries a valid value", async () => {
    seed([phoneImage("AAA")]);
    await createDesktopRepositories(db).ocr.applyContactText(
      imageHashOf(phoneImage("AAA")),
      "+375296319585",
      "+375 29 6319585",
      true,
    );
    const engine = fakeEngine("+375 29 0000000");
    const result = await runOcrPass(db, { images: imagesOf("AAA"), engine });

    expect(result).toMatchObject({ done: 0, total: 0 });
    expect(engine.calls).toHaveLength(0);
    expect(contactRows()[0]).toEqual({
      value: "+375296319585",
      valueRaw: "+375 29 6319585",
      valid: 1,
    });
  });

  it("does not re-read a valid contact under a new engine version", async () => {
    seed([phoneImage("AAA")]);
    await createDesktopRepositories(db).ocr.applyContactText(
      imageHashOf(phoneImage("AAA")),
      "+375296319585",
      "+375 29 6319585",
      true,
    );
    const engine = fakeEngine("+375 29 0000000");
    const result = await runOcrPass(db, {
      images: imagesOf("AAA"),
      engine,
      engineVersion: `${OCR_ENGINE}+v2`,
    });

    expect(result).toMatchObject({ done: 0, total: 0 });
    expect(engine.calls).toHaveLength(0);
  });

  it("skips an image whose bytes this run does not have", async () => {
    seed([phoneImage("AAA")]);
    const engine = fakeEngine("+375 29 6319585");

    const result = await runOcrPass(db, { images: new Map(), engine });

    expect(result).toMatchObject({ done: 0, total: 0, failed: 0 });
    expect(engine.calls).toHaveLength(0);
  });

  it("survives a broken engine and reports how many images it could not read", async () => {
    seed([phoneImage("AAA"), phoneImage("BBB")]);
    const engine: OcrEngine = {
      async recognise(): Promise<string> {
        throw new Error("model is missing");
      },
      async close(): Promise<void> {},
    };

    const result = await runOcrPass(db, { images: imagesOf("AAA", "BBB"), engine });

    expect(result.failed).toBe(2);
    expect(result.error).toContain("model is missing");
    expect(contactRows().every((row) => row.value === null)).toBe(true);
  });

  it("keeps recognised text when the same card is crawled again", async () => {
    seed([phoneImage("AAA")]);
    const engine = fakeEngine("+375 29 6319585");
    await runOcrPass(db, { images: imagesOf("AAA"), engine });

    // A later sync rewrites the contacts from the card, image by image.
    seed([phoneImage("AAA")]);

    expect(contactRows()[0]).toEqual({ value: "+375296319585", valueRaw: "+375 29 6319585", valid: 1 });
    const second = await runOcrPass(db, { images: imagesOf("AAA"), engine });
    expect(second).toMatchObject({ done: 0, total: 0 });
    expect(engine.calls).toHaveLength(1);
  });

  it("spends an attempt when the engine throws, so it stops after three passes", async () => {
    seed([phoneImage("AAA")]);
    let calls = 0;
    const engine: OcrEngine = {
      async recognise(): Promise<string> {
        calls += 1;
        throw new Error("sharp cannot decode this");
      },
      async close(): Promise<void> {},
    };

    for (let pass = 0; pass < 4; pass += 1) {
      await runOcrPass(db, { images: imagesOf("AAA"), engine });
    }

    expect(calls).toBe(3);
    expect(contactRows()[0]).toEqual({ value: null, valueRaw: null, valid: 0 });
  });

  it("does not let one unreadable image block the rest of the queue", async () => {
    const labels = ["AAA", "BBB", "CCC", "DDD", "EEE"];
    seed(labels.map(phoneImage));
    const bad = imageHashOf(phoneImage("AAA"));
    const engine: OcrEngine = {
      async recognise(bytes: Buffer): Promise<string> {
        if (bytes.toString() === "AAA") throw new Error("sharp cannot decode this");
        return "+375 29 6319585";
      },
      async close(): Promise<void> {},
    };

    const result = await runOcrPass(db, { images: imagesOf(...labels), engine, concurrency: 1 });

    expect(result.failed).toBe(1);
    expect(result.done).toBe(4);
    expect(contactRows().filter((row) => row.value !== null)).toHaveLength(4);
    expect(db.prepare("SELECT attempts FROM ocr_cache WHERE image_hash = ?").get(bad)).toEqual({
      attempts: 1,
    });
  });

  it("gives up on a recognition that never answers", async () => {
    seed([phoneImage("AAA")]);
    const engine: OcrEngine = {
      async recognise(): Promise<string> {
        return new Promise<string>(() => {});
      },
      async close(): Promise<void> {},
    };

    const result = await runOcrPass(db, {
      images: imagesOf("AAA"),
      engine,
      recogniseTimeoutMs: 50,
    });

    expect(result).toMatchObject({ done: 0, failed: 1 });
    expect(result.error).toContain("longer than 50 ms");
  });

  it("stops early when every image fails in a row", async () => {
    const labels = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"];
    seed(labels.map(phoneImage));
    const engine: OcrEngine = {
      async recognise(): Promise<string> {
        throw new Error("engine cannot start");
      },
      async close(): Promise<void> {},
    };

    const result = await runOcrPass(db, { images: imagesOf(...labels), engine, concurrency: 1 });

    expect(result.failed).toBe(3);
    expect(result.total).toBe(6);
    expect(result.error).toContain("engine cannot start");
  });
});
