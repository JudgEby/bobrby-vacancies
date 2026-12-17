/**
 * Post-package smoke test, run by `scripts/desktop/build.mjs` with the packaged
 * Electron binary in its Node role and NODE_PATH pointing at the packaged
 * dependency trees. It proves that the pruned trees still load everything the
 * crawl needs: SQLite, cheerio and the real OCR recipe on a reference image.
 *
 * Usage: smoke-ocr <sample-png> <expected-value>
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { createEngine } from "../../lib/ocr";
import { validateContact } from "../../lib/ocr-validate";

const require = createRequire(import.meta.url);

interface Statement {
  get(): { ok: number };
}

interface Database {
  prepare(sql: string): Statement;
  close(): void;
}

async function main(): Promise<void> {
  const sample = process.argv[2];
  const expected = process.argv[3];
  if (sample === undefined || expected === undefined) {
    throw new Error("usage: smoke-ocr <sample-png> <expected-value>");
  }

  const Database = require("better-sqlite3") as new (filename: string) => Database;
  const db = new Database(":memory:");
  try {
    const row = db.prepare("SELECT 1 AS ok").get();
    if (row.ok !== 1) throw new Error("sqlite answered an unexpected value");
  } finally {
    db.close();
  }

  const cheerio = require("cheerio") as {
    load(html: string): (selector: string) => { text(): string };
  };
  if (cheerio.load("<div class='probe'>ok</div>")(".probe").text() !== "ok") {
    throw new Error("cheerio parsed an unexpected value");
  }

  const engine = createEngine();
  try {
    const text = await engine.recognise(readFileSync(sample), "phone");
    const value = validateContact("phone", text).value;
    if (value !== expected) {
      throw new Error(`recognised ${JSON.stringify(text)} (${value}), expected ${expected}`);
    }
    console.log(`smoke: ok ${value}`);
  } finally {
    await engine.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exit(1);
});
