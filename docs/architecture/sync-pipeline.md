# Sync pipeline

Covers: `lib/sync.ts` (the crawl), `scripts/sync.ts` (`npm run sync`), the
sync-spawning route under `app/api/sync/` and the progress polling the list page
does (both planned).
Read when: changing the crawl, the retrying, the archiving rule, the run lock,
the OCR pass, or asking why a sync finished as `partial`.

Status: the crawl and the command are `implemented`; the API route, the progress
bar and the OCR pass are `Planned (not implemented)`.

## Why a separate process

The crawl takes about half a minute today and several minutes once the OCR pass
exists, and the OCR pass is CPU-bound. Inside a Next.js request it would die on
the first hot reload, block other requests, and lose its progress. So the crawl
runs on its own: today through `npm run sync` (`tsx scripts/sync.ts`); Phase 8
adds an API route that spawns the same command with `detached: true`,
`stdio: 'ignore'` and `child.unref()`. The only channel back is the `sync_runs`
table.

## One run, step by step

`runSync(db, deps)` in `lib/sync.ts` returns a `SyncResult` whose `status` is
`ok`, `partial`, `failed` or `locked`.

1. **Take the lock.** `startSyncRun` in `lib/sync-runs.ts` inserts a `sync_runs`
   row with `status='running'`, the current `pid` and `heartbeat_at = now`. Every
   `updateSyncRun` call refreshes the heartbeat. If a `running` row exists and its
   heartbeat is younger than `STALE_LOCK_MINUTES` (30), `runSync` returns `locked`
   with the current run's id and never touches the network; an older heartbeat
   means the crawl is dead — the row is marked `failed` and the new run takes
   over. The lock is judged by the heartbeat, not by the pid: Windows reuses
   process numbers, so a crashed run's pid can belong to an unrelated program.
2. **Read the shape of the section.** Fetch page 1 (`baseUrl`), read the expected
   total from `span.page_listing_counter` and the page count from the last
   `.std__pagination_item[data-page]`. Both go into the run row.
3. **Fetch pages 2..N** with `PAGE_DELAY_MS` (1200 ms) before each request. Every
   request gets one attempt plus three retries, waiting 2 s, 5 s and 10 s
   (`RETRY_DELAYS_MS`). A page that still fails is recorded in `failedPages` and
   the crawl moves on.
4. **Parse and collect** every card into one `Map` keyed by `external_id`; a page
   that answered but does not parse (`ParserError`) ends the run `failed` on the
   spot. Nothing has been written yet, so the database keeps its previous data.
5. **Decide the run status.** `partial` when a page was lost or when fewer than
   `MIN_COVERAGE_RATIO` (90%) of the counter was collected; `ok` otherwise. The
   10% tolerance exists because the section changes while it is being crawled.
6. **Write, once.** One transaction: `upsertVacancy` per card by `external_id`;
   `archiveMissing(db, run.startedAt)` only on `ok`, setting `removed_at` on every
   row not seen in this run. A `partial` run archives nothing.
7. **Close the run.** Write the counters — `pages_total`, `pages_done`, `found`,
   `inserted`, `updated`, `archived`, `error` — and `finished_at`.

## Politeness

- One request at a time, 1200 ms apart; no parallel page fetches.
- A browser `User-Agent`; `REQUEST_TIMEOUT_MS` (30 s) per request.
- No use of the site's own keyword search (`robots.txt` disallows `?kw=`).

## The command

`npm run sync` runs `scripts/sync.ts`, prints one line per page and a closing
summary, and exits with:

| Exit | Meaning |
|---|---|
| 0 | run `ok` |
| 1 | run `partial` or `failed` — read the `error` column of the run |
| 2 | another run holds the lock; nothing was fetched |

The database is `data/app.db`, or `BOBRBY_DB_PATH`.

## Automatic refresh

Planned (Phase 8). The list page reads the newest `ok` run on render. If it is
older than 12 hours and no run is active, the client calls `POST /api/sync` once
after hydration. The trigger never lives in a route that can fire several times
per second.

## Contact recognition

Planned (Phase 4). The crawl already stores one `vacancy_contacts` row per
contact image with its `image_hash` and no text:

- Decode the base64 payload of each contact image; `image_hash = sha256(bytes)`.
- Preprocess with `sharp`: upscale x4 (nearest neighbour), greyscale, normalise,
  threshold. Tesseract reads 560x112 comfortably.
- Recognise with `tesseract.js`, language `eng`, and a per-kind character
  whitelist: digits and `+()-` for phones, letters, digits and `@._-` for
  e-mail.
- Validate: a phone is accepted as `+375XXXXXXXXX`, `80XXXXXXXXX`,
  `375XXXXXXXXX` or a 9-digit local number and stored normalised to `+375`; an
  e-mail must match `^[^@\s]+@[^@\s]+\.[a-z]{2,}$`.
- An invalid result keeps its raw text, is shown as approximate, and is retried
  by later syncs until three attempts are spent.

## Failure modes

| Situation | Result |
|---|---|
| one page fails after retries | run `partial`, nothing archived, the page number in `error` |
| the crawl collects under 90% of the counter | run `partial`, nothing archived |
| the site changes markup so a card does not parse | run `failed`, database unchanged apart from the run row |
| page 1 fails | run `failed` — the shape of the section is unknown |
| a dev server restarts mid-run | the detached child continues; progress still comes from `sync_runs` |
| two syncs at once | the second returns `locked` and fetches nothing |
