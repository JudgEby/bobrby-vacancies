# Sync pipeline

Covers: `core/use-cases/sync.ts` and `lib/sync.ts` (the crawl),
`scripts/sync.ts` (`npm run sync`), `core/use-cases/ocr-pass.ts`, `lib/ocr.ts`,
`core/domain/ocr-validate.ts` and `adapters/desktop/ocr-engine.ts` (contact
recognition), the desktop HTTP and repository adapters (`adapters/desktop/`),
`core/domain/sync.ts` (the lock and auto-refresh rules),
`core/use-cases/sync-status.ts` (the status read model),
`lib/sync-control.ts` (the lock check and the detached spawn),
`lib/sync-poll.ts` (what one status answer means), `lib/sync-summary.ts`
(the last-run report), the routes under `app/api/sync/`, `app/api/settings/` and
`app/_components/sync-panel.tsx` and the shared crawl watch
`app/_ui/sync-watch.tsx`.
Read when: changing the crawl, the retrying, the archiving rule, the run lock,
the OCR pass, the «Обновить» button, the progress bar or the auto-refresh
timers.

Status: the crawl, the command and the OCR pass are `implemented` in the shared
core (Phase 11) behind the desktop facades; the API routes, the progress bar and
the automatic refresh are `implemented` (Phase 8).

## Why a separate process

The crawl takes about half a minute today and several minutes once the OCR pass
exists, and the OCR pass is CPU-bound. Inside a Next.js request it would die on
the first hot reload, block other requests, and lose its progress. So the crawl
runs on its own: `npm run sync` (`tsx scripts/sync.ts`) for a hand-run crawl,
and `POST /api/sync`, which spawns the same entry point with `detached: true`,
`stdio: 'ignore'` and `child.unref()`. The only channel back is the `sync_runs`
table.

## One run, step by step

`runSync(db, deps)` in `lib/sync.ts` is the desktop facade over
`runSync(repos, deps)` in `core/use-cases/sync.ts`: it supplies the async
repository adapter, Node HTTP, SHA-256, and the tesseract.js engine factory. The
core returns a `SyncResult` whose `status` is `ok`, `partial`, `failed` or
`locked`.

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
6. **Write, once.** Prepare every card (`prepareVacancy` computes the content
   hash and contact image hashes through the injected hash port), then one
   `Repositories.transaction`: `upsertMany` writes the prepared cards by
   `external_id`; `archiveMissing(startedAt)` only on `ok`, setting `removed_at`
   on every row not seen in this run. A `partial` run archives nothing. The
   desktop adapter loops its per-card write; the Android adapter sends the whole
   crawl as batch SQL statements, because one bridge call per row and contact
   turned the phone's write into about a hundred seconds (see
   `data-model.md` §Repository ports).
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

`isAutoSyncDue` in `core/domain/sync.ts` decides (the desktop helper
`shouldAutoSync` in `lib/sync-control.ts` reads the rows for it), and
`buildSyncStatus` in `core/use-cases/sync-status.ts` hands the answer to the
page as `autoSyncDue`. The rule, in order:

1. the switch in `settings` (`auto-sync-enabled`, on when the row is missing) is
   off → no automatic crawl;
2. a run holds the lock → no;
3. the newest run of any status finished less than `AUTO_SYNC_RETRY_MINUTES`
   (15) ago → no, so a site that is down is not asked again on every reload;
4. the newest of the newest `ok` or `partial` run and the newest successful
   device sync that left vacancies in the base (`sync_devices.last_sync_at`,
   counted only while `vacancies.hasAny()` is true) is less than
   `AUTO_SYNC_INTERVAL_HOURS` (12) ago → no;
5. otherwise → yes, including an empty database, so the first crawl starts by
   itself — except in the desktop and Android apps, where the sidebar's
   first-run question holds the automatic start until the owner picks
   «Обновить сейчас» (`ui-and-api.md` §Frame and sidebar); «Синхронизировать»
   holds it for the session.

`partial` counts as fresh on purpose: one broken page on the site would
otherwise restart a several-minute crawl on every page load. A successful
device sync counts only while the base holds at least one vacancy row, so two
empty devices syncing nothing do not delay the first crawl. `shouldAutoSync`
in `lib/sync-control.ts` reads the same inputs from the database;
`buildSyncStatus` reads them through the repositories.

The client (`useSyncWatch`, owned by `Sidebar` and used through `SyncPanel`)
starts at most one crawl per page load, only when the
server said `autoSyncDue` — or when the owner pressed «Обновить сейчас» in the
first-run question, whatever the automatic switch says — and never from a route
that can be hit many times per second.

## Starting the crawl

`POST /api/sync` → `startSyncResponse` → `startSync` → `spawnSyncProcess`:

```
spawn(process.execPath, ["--import", "tsx", "scripts/sync.ts"], {
  cwd, detached: true, stdio: "ignore", windowsHide: true, unref()
})
```

`--import tsx` runs the TypeScript entry point without a build step, the same
file `npm run sync` runs. `detached` plus `stdio: "ignore"` is what lets the
crawl outlive the request, a Next.js reload and a closed terminal; the child's
stderr is the one stream that is kept, appended to `data/sync.stderr.log`
(git-ignored), because a child that dies before it writes its run row leaves no
other trace. `tsx` is a devDependency, so the spawn needs a full `npm install`,
not `npm ci --omit=dev`.

Answers: `202 {"ok":true,"pid"}` accepted, `409
{"error":"sync already running","currentRunId"}` when a live run holds the lock,
`500 {"error"}` when the process could not start.

The check in `startSync` only saves the owner a confusing process; the real
guard is the database lock inside the child, because two presses a moment apart
both pass it and the second child then returns `locked` without fetching
anything.

`POST /api/sync/cancel` is the desktop app's quit path: `cancelSync` stops the
crawl process of the current live run and finishes its row as `failed`, so the
lock does not outlive the program by up to `STALE_LOCK_MINUTES`. With nothing
running it answers `{cancelled: false, pid: null}` and touches nothing.

## Progress and the last run

`GET /api/sync/status` (`force-dynamic`, `cache-control: no-store`) returns
`{autoSyncEnabled, autoSyncDue, current, last, lastCompleted}` from
`buildSyncStatus` in `core/use-cases/sync-status.ts`. `current` is a run whose heartbeat is younger than
`STALE_LOCK_MINUTES`: a run whose heartbeat stopped is dead whatever its row
says, and reporting it as current would freeze the button and the bar for good.
The panel polls once a second while a run exists, draws `pagesDone/pagesTotal`,
switches to `ocrDone/ocrTotal` once every page is read, and calls
`router.refresh()` when the run disappears so the list matches the fresh data.

What one answer means is decided by `interpretStatus` in `lib/sync-poll.ts`:
a run visible → draw it; no run but a press is waiting → keep asking until
`START_TIMEOUT_MS` (20 s), then report that the child never wrote its row; no
run and none was drawn before → stop; no run after one was drawn → the crawl
ended, refresh the list.

`describeLastRun` and `describeRunDetails` in `lib/sync-summary.ts` turn the run
row into the owner's line («Последний сбор: сегодня, 12:15 — успешно · найдено
938 · страниц 19 из 19») and its details; a failed run shows its `error` text.

## Contact recognition

`runOcrPass` in `core/use-cases/ocr-pass.ts` (called by `runSync` after the
write transaction and before the run is closed; `lib/ocr.ts` is the desktop
facade with `runOcrPass(db, options)`). It writes cache and contact text through
the async repository ports in transactions and leaves engine and image failures
as counted attempts. The crawl keeps the PNG bytes of every contact image in
memory (they are already parsed into the card), so the database stores only the
hash and no new column was needed.

1. **Copy what is already known.** Every `ocr_cache` row of the current engine
   version is applied to the contact rows that carry its `image_hash`. A vacancy
   that arrives with an image recognised months ago costs no engine call.
2. **Read what is missing.** An image is a candidate when this engine has no
   valid reading of it (no cache entry, or an entry with `valid = 0` and
   `attempts < 3`) **and** at least one `vacancy_contacts` row with its
   `image_hash` still lacks a valid value (`value` is null or empty, or
   `valid = 0`). So an image whose contacts were all recognised — by this
   engine or by the other device and brought over by a device sync — is not
   read again, while a new vacancy with the same image and no remembered
   value makes it a candidate once more. An image whose bytes this run does not
   hold is skipped and stays out of `total` — a later crawl brings it.
3. **Recognise, once per image.** Up to two workers; each distinct `image_hash` is
   read once and its text is written to `ocr_cache` and to every contact row
   with that hash.
4. **Validate.** `core/domain/ocr-validate.ts` turns the engine text into a value: a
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
`adapters/desktop/ocr-engine.ts` is the cache key and names the engine version,
the model and the recipe, so changing any of them starts a new cache. Only
images whose contacts are still invalid are read again with the new key: a
contact that already carries a valid value is trusted and stays as it is.

An OCR failure never changes the run status: the cards are already written. The
reason lands in the run's `error` column (`ocr: …`), one unreadable image is
counted and skipped, and after three failures in a row the pass stops instead of
grinding through a thousand images. `npm run sync -- --no-ocr` skips the pass
entirely; the recognised text already stored is kept, because `upsertVacancy`
carries it over when the same image comes back.

The OCR pass writes in batches: cached readings are applied to the contact rows
with one `applyContactTexts` call inside one transaction, and fresh recognition
results (successes and failures) are collected and flushed every
`OCR_WRITE_BATCH` (25) images through one transaction with `upsertCaches` and
`applyContactTexts`, with any remainder flushed before the pass resolves. A
crash can therefore lose at most the last partial batch, which the next sync
recognises again; progress still advances per image and the run row is updated
every 25 images after that batch has been stored. On the phone this turns the
former per-image transactions and contact updates into a few multi-row
statements.

## Failure modes

| Situation | Result |
|---|---|
| one page fails after retries | run `partial`, nothing archived, the page number in `error` |
| the crawl collects under 90% of the counter | run `partial`, nothing archived |
| the site changes markup so a card does not parse | run `failed`, database unchanged apart from the run row |
| page 1 fails | run `failed` — the shape of the section is unknown |
| a dev server restarts mid-run | the detached child continues; progress still comes from `sync_runs` |
| two syncs at once | the second returns `locked` and fetches nothing |
| a second press of «Обновить» during a run | `409` with the running run's id; nothing is spawned |
| the switch is off | no automatic crawl; the button still works |
