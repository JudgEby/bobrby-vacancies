import { getDatabase } from "../lib/db";
import { runSync } from "../lib/sync";

/**
 * `npm run sync`: one crawl of the whole section, logged line by line.
 *
 * Exit codes: 0 the run is `ok`, 1 `partial` or `failed`, 2 another run holds
 * the lock. Everything a caller needs afterwards is in the `sync_runs` row.
 */
const db = getDatabase();

runSync(db, { log: (line) => console.log(line) })
  .then((result) => {
    console.log(
      `sync ${result.status}: ${result.pagesDone}/${result.pagesTotal ?? "?"} pages, ` +
        `${result.found} found, ${result.inserted} inserted, ${result.updated} updated, ` +
        `${result.archived} archived${result.error ? ` — ${result.error}` : ""}`,
    );
    process.exit(result.status === "ok" ? 0 : result.status === "locked" ? 2 : 1);
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
