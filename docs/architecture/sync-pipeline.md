# Sync pipeline

Covers: `scripts/sync.mjs`, the sync-spawning route under `app/api/sync/`, and
the progress polling the list page does (nothing exists yet).
Read when: changing the crawl, the archiving rule, the run lock, the OCR pass,
or asking why a sync finished as `partial`.

Status: `Planned (not implemented)` for the crawl itself; the tables it needs —
`sync_runs` and the run lock — exist in `lib/sync-runs.ts`.

## Why a separate process

The crawl takes minutes on the first run (19 pages plus about 1 800 contact
images) and the OCR pass is CPU-bound. Inside a Next.js request it would die on
the first hot reload, block other requests, and lose its progress. So an API
route spawns `node scripts/sync.mjs` with `detached: true`, `stdio: 'ignore'`
and `child.unref()`; the child survives a dev-server restart, and the only
channel back is the `sync_runs` table.

## One run, step by step

1. **Take the lock.** `startSyncRun` in `lib/sync-runs.ts` inserts a `sync_runs`
   row with `status='running'`, the current `pid` and `heartbeat_at = now`. Every
   `updateSyncRun` call refreshes the heartbeat. If a `running` row exists and its
   heartbeat is younger than `STALE_LOCK_MINUTES` (30), it refuses with
   `SyncLockedError`; an older heartbeat means the crawl is dead — the row is
   marked `failed` and the new run takes over. The lock is judged by the
   heartbeat, not by the pid: Windows reuses process numbers, so a crashed run's
   pid can belong to an unrelated program.
2. **Read the shape of the section.** Fetch page 1; read the expected total from
   `span.page_listing_counter` and the expected page count from the last
   `.std__pagination_item[data-page]`. Record both in the run row.
3. **Fetch pages 2..N** with a 1200 ms delay between requests. On a network
   error or a non-200 answer retry three times with 2 s, 5 s and 10 s delays.
4. **Parse and upsert** each card by `external_id`: insert new rows with
   `first_seen_at = last_seen_at = now`; on an existing row update the
   site-owned columns, set `last_seen_at = now`, clear `removed_at`, and
   recompute `content_hash`. `vacancy_state` and `employer_hidden` are never
   touched here.
5. **Decide the run status.** If every page was fetched and the collected card
   count is at least 90% of the expected total, finish `ok` and set
   `removed_at = now` on every row not seen in this run. Otherwise finish
   `partial` and archive nothing. A 10% tolerance exists because the section
   changes while it is being crawled.
6. **OCR pass.** Collect every contact image whose cache entry is missing, plus
   every entry with `valid = 0` and `attempts < 3`. Recognise with at most two
   workers, upsert `ocr_cache`, write the results into `vacancy_contacts`.
7. **Close the run.** Write the counters and `finished_at`.

## Politeness

- One request at a time, 1200 ms apart; no parallel page fetches.
- One automatic run per 12 hours. The manual button may start another, but a
  running lock still applies.
- No use of the site's own keyword search (`robots.txt` disallows `?kw=`).

## Automatic refresh

The list page reads the newest `ok` run on render. If it is older than 12 hours
and no run is active, the client calls `POST /api/sync` once after hydration.
The trigger never lives in a route that can fire several times per second.

## Contact recognition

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
| one page fails after retries | run `partial`, nothing archived, error recorded |
| the site changes markup so a card has no title | parser throws, run `failed`, database unchanged apart from the run row |
| a dev server restarts mid-run | the detached child continues; progress still comes from `sync_runs` |
| two sync requests at once | the second is refused by the lock |
