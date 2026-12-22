import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runOcrPass, type OcrEngine } from "../lib/ocr";
import type { ContactKind } from "../lib/ocr-validate";
import { getLastSyncRun } from "../lib/sync-runs";
import { runSync } from "../lib/sync";
import { createTestDatabase, type TestDatabase } from "./helpers/database";
import { startSiteServer, type SiteServer } from "./helpers/site-server";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const noDelay = async (): Promise<void> => {};

let test: TestDatabase;
let db: Database.Database;
let server: SiteServer | null = null;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
});

afterEach(async () => {
  await server?.close();
  server = null;
  test.close();
});

/** An engine that answers every image with a valid value of its kind. */
function fakeEngine(): OcrEngine & { calls: number } {
  const engine = {
    calls: 0,
    async recognise(_bytes: Buffer, kind: ContactKind): Promise<string> {
      engine.calls += 1;
      return kind === "phone" ? "+375 29 6319585" : "jobs@example.by";
    },
    async close(): Promise<void> {},
  };
  return engine;
}

function contactsWithText(): Array<{ value: string | null; valid: number }> {
  return db
    .prepare("SELECT value, valid FROM vacancy_contacts WHERE value IS NOT NULL")
    .all() as Array<{ value: string | null; valid: number }>;
}

describe("runSync: contact recognition", () => {
  it("recognises the contact images of the crawl and counts them", async () => {
    server = await startSiteServer();
    const engine = fakeEngine();

    const result = await runSync(db, {
      baseUrl: server.url,
      sleep: noDelay,
      skipOcr: true,
      now: () => NOW,
      ocr: { engine },
    });

    expect(result.ocrTotal).toBe(0);

    // The crawl wrote contacts with no text; the pass fills the images it holds.
    const pass = await runOcrPass(db, {
      images: new Map(
        (
          db.prepare("SELECT image_hash FROM vacancy_contacts").all() as Array<{ image_hash: string }>
        ).map((row) => [row.image_hash, Buffer.from(row.image_hash)]),
      ),
      engine,
    });

    expect(pass.total).toBeGreaterThan(100);
    expect(pass.done).toBe(pass.total);
    // One recognition per distinct image, but every card that carries that
    // image gets the text: more rows than images.
    expect(contactsWithText().length).toBeGreaterThan(pass.total);
    expect(contactsWithText().every((row) => row.valid === 1)).toBe(true);
  });

  it("runs the pass as part of a sync and reports its counters on the run", async () => {
    server = await startSiteServer();
    const engine = fakeEngine();

    const result = await runSync(db, {
      baseUrl: server.url,
      sleep: noDelay,
      now: () => NOW,
      ocr: { engine },
    });

    expect(result.status).toBe("ok");
    expect(result.ocrTotal).toBeGreaterThan(100);
    expect(result.ocrDone).toBe(result.ocrTotal);
    expect(engine.calls).toBe(result.ocrTotal);
    const run = getLastSyncRun(db);
    expect(run?.ocrDone).toBe(result.ocrDone);
    expect(run?.ocrTotal).toBe(result.ocrTotal);
  });

  it("skips the pass when asked and keeps the crawled cards", async () => {
    server = await startSiteServer();
    const engine = fakeEngine();

    const result = await runSync(db, {
      baseUrl: server.url,
      sleep: noDelay,
      skipOcr: true,
      now: () => NOW,
      ocr: { engine },
    });

    expect(result.status).toBe("ok");
    expect(result.ocrDone).toBe(0);
    expect(result.ocrTotal).toBe(0);
    expect(engine.calls).toBe(0);
    expect(contactsWithText()).toHaveLength(0);
  });

  it("keeps the run ok when the engine cannot start", async () => {
    server = await startSiteServer();
    const broken: OcrEngine = {
      async recognise(): Promise<string> {
        throw new Error("model is missing");
      },
      async close(): Promise<void> {},
    };

    const result = await runSync(db, {
      baseUrl: server.url,
      sleep: noDelay,
      now: () => NOW,
      ocr: { engine: broken },
    });

    expect(result.status).toBe("ok");
    expect(result.found).toBe(949);
    expect(result.error).toContain("ocr");
    expect(result.error).toContain("model is missing");
    expect(getLastSyncRun(db)?.status).toBe("ok");
  });

  it("does not recognise the same image twice on a second run", async () => {
    server = await startSiteServer();
    const engine = fakeEngine();

    await runSync(db, { baseUrl: server.url, sleep: noDelay, now: () => NOW, ocr: { engine } });
    const firstCalls = engine.calls;
    const second = await runSync(db, { baseUrl: server.url, sleep: noDelay, now: () => NOW, ocr: { engine } });

    expect(second.ocrTotal).toBe(0);
    expect(engine.calls).toBe(firstCalls);
    const distinct = db
      .prepare("SELECT COUNT(DISTINCT image_hash) AS n FROM vacancy_contacts WHERE value IS NOT NULL")
      .get() as { n: number };
    expect(distinct.n).toBe(firstCalls);
  }, 20_000);
});
