# Sync pipeline

Covers: `lib/sync.ts` (the crawl), `scripts/sync.ts` (`npm run sync`),
`lib/ocr.ts` and `lib/ocr-validate.ts` (contact recognition), the
sync-spawning route under `app/api/sync/` and the progress polling the list page
does (both planned).
Read when: changing the crawl, the retrying, the archiving rule, the run lock,
the OCR pass, or asking why a sync finished as `partial`.

Status: the crawl, the command and the OCR pass are `implemented`; the API route
and the progress bar are `Planned (not implemented)`.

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

`runOcrPass` in `lib/ocr.ts`, called by `runSync` after the write transaction and
before the run is closed. The crawl keeps the PNG bytes of every contact image in
memory (they are already parsed into the card), so the database stores only the
hash and no new column was needed.

1. **Copy what is already known.** Every `ocr_cache` row of the current engine
   version is applied to the contact rows that carry its `image_hash`. A vacancy
   that arrives with an image recognised months ago costs no engine call.
2. **Read what is missing.** A contact is a candidate when it has no cache entry,
   or its entry is `valid = 0` with `attempts < 3`. An image whose bytes this run
   does not hold is skipped and stays out of `total` — a later crawl brings it.
3. **Recognise, once per image.** Up to two workers; each distinct `image_hash` is
   read once and its text is written to `ocr_cache` and to every contact row
   with that hash.
4. **Validate.** `lib/ocr-validate.ts` turns the engine text into a value: a
   phone becomes `+375XXXXXXXXX`, an e-mail is lowercased and shape-checked. An
   invalid result keeps its raw text, is stored with `valid = 0` and is retried
   by later syncs until its third attempt. An image that makes the engine throw,
   or one that does not answer within 60 s, spends an attempt the same way and
   keeps no text, so it can never become a permanent candidate.
5. **Report.** `ocr_done` and `ocr_total` go onto the run row, updated every 25
   images so the lock heartbeat stays fresh through a long first pass.
   `ocr_done` counts recognised images only — it never goes backwards, and a
   failed image leaves `ocr_done` below `ocr_total`. The pass stops early only
   when the engine has recognised nothing at all and three images in a row
   failed, which means the engine itself is broken; a few unreadable images
   among good ones never stop the queue.

Preprocessing and engine recipe: a `median(3)` filter on the source pixels
(`sharp` runs it before the upscale and the order of the calls does not change
that), x4 nearest-neighbour upscale, greyscale, `normalise()`, **no threshold**
(it destroys thin e-mail glyphs), the `4.0.0_best_int` English model from the
local `@tesseract.js-data/eng` package, PSM 7 (single line) and a per-kind
character whitelist. The recipe was measured, not assumed: on ten reference
images the threshold variants scored 5/10 and 0/10 while this one scores 10/10,
and without the median filter the engine splits a `9` and reads eight digits
where the image holds seven — that cost twelve phones on the live corpus
(827/839 valid with the filter missing, 839/839 with it). `OCR_ENGINE` in
`lib/ocr.ts` is the cache key and names the engine version, the model and the
recipe, so changing any of them invalidates the whole cache.

An OCR failure never changes the run status: the cards are already written. The
reason lands in the run's `error` column (`ocr: …`), one unreadable image is
counted and skipped, and after three failures in a row the pass stops instead of
grinding through a thousand images. `npm run sync -- --no-ocr` skips the pass
entirely; the recognised text already stored is kept, because `upsertVacancy`
carries it over when the same image comes back.

## Failure modes

| Situation | Result |
|---|---|
| one page fails after retries | run `partial`, nothing archived, the page number in `error` |
| the crawl collects under 90% of the counter | run `partial`, nothing archived |
| the site changes markup so a card does not parse | run `failed`, database unchanged apart from the run row |
| page 1 fails | run `failed` — the shape of the section is unknown |
| a dev server restarts mid-run | the detached child continues; progress still comes from `sync_runs` |
| two syncs at once | the second returns `locked` and fetches nothing |
