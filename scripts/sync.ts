import { getDatabase } from "../lib/db";
import { runSync } from "../lib/sync";

/**
 * `npm run sync`: one crawl of the whole section, then the contact images are
 * read, logged line by line.
 *
 * Exit codes: 0 the run is `ok`, 1 `partial` or `failed`, 2 another run holds
 * the lock. Everything a caller needs afterwards is in the `sync_runs` row.
 *
 * `--no-ocr` skips the contact recognition: the crawl then takes half a minute
 * instead of minutes, and contacts stay without text.
 */
const db = getDatabase();
const skipOcr = process.argv.includes("--no-ocr");

runSync(db, { log: (line) => console.log(line), skipOcr })
  .then((result) => {
    console.log(
      `sync ${result.status}: ${result.pagesDone}/${result.pagesTotal ?? "?"} pages, ` +
        `${result.found} found, ${result.inserted} inserted, ${result.updated} updated, ` +
        `${result.archived} archived, OCR ${result.ocrDone}/${result.ocrTotal}` +
        `${result.error ? ` — ${result.error}` : ""}`,
    );
    process.exit(result.status === "ok" ? 0 : result.status === "locked" ? 2 : 1);
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
