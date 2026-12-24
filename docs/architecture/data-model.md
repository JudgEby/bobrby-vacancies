# Data model

Covers: `data/app.db`, the SQLite schema and its invariants: the baseline DDL
lives in `lib/schema.ts`, the versioned migration list, backups and restore in
`lib/migrations.ts`, the opener in `lib/db.ts`, the queries in
`lib/repository.ts` and `lib/sync-runs.ts`, the owner's commands in
`core/use-cases/state-commands.ts`, `core/use-cases/tag-commands.ts` and
`core/use-cases/undo.ts`, and the shared repository ports in
`core/ports/repositories.ts` with the desktop adapter in
`adapters/desktop/repositories.ts` reached through `lib/repositories.ts` and the
Android adapter in `adapters/capacitor/repositories.ts` with its migrations in
`adapters/capacitor/migrations.ts` (`android.md`).
Read when: adding a field, writing a query, changing how marks, tags or archive
state are stored, or wondering why owner data lives in a separate table.
Device sync tables and merge rules: `device-sync.md`.

Status: implemented (Phase 2). `lib/db.ts` opens the file, sets WAL, foreign
keys and a 5 s busy timeout, and runs the versioned migrations
(`migrateDatabase`) that bring it to the schema of this build;
`instrumentation.ts` (project root — the only place Next.js picks it up) opens
it when the server boots, so a missing `data/app.db` is created at startup.
`data/` is git-ignored except `data/.gitkeep`. The owner's marks, notes and
employer hides are written by `applyStateCommand` in
`core/use-cases/state-commands.ts` (Phase 6, moved to the core in Phase 12);
no column was added for them.

## Repository ports

The queries stay in `lib/repository.ts` on the desktop (`better-sqlite3`). The
shared `Repositories` contract in `core/ports/repositories.ts` exposes them as
async per-area repositories (`vacancies`, `state`, `tags`, `settings`,
`actions`, `syncRuns`, `ocr`) plus `transaction(work)`.
`adapters/desktop/repositories.ts` implements the contract over the synchronous
helpers: every call joins one promise queue, `transaction` opens
`BEGIN IMMEDIATE`, queues other calls until it commits or rolls back, and
rejects nested transactions. Schema, migrations, table names and the database
path did not change. `tests/helpers/repository-contract.ts` is the shared
contract suite and runs on both adapters: desktop entry
`tests/desktop-repositories.test.ts`, Android entry
`tests/capacitor-repositories.test.ts` (which also compares every table
row-for-row with the desktop adapter and round-trips a contact image BLOB).
`adapters/capacitor/repositories.ts` ports the same SQL to the async
`SqlDriver` of the SQLite plugin; Android has no `AsyncLocalStorage`, so the
outer-repositories-inside-transaction guard is a flag around the synchronous
call of the work callback. Its `upsertMany` writes a crawl in a few bridge
calls instead of several per vacancy: unchanged vacancies refresh only
`last_seen_at` (and clear `removed_at`), new vacancies, contacts and contact
images go in chunked multi-row inserts (chunks stay under SQLite's bound
parameter limit), and a vacancy's contacts are rewritten only when its card's
contact set, order or operators changed; when they are rewritten, recognised
OCR text is carried over by `(kind, image_hash)` as in `upsert`. The desktop
`upsertMany` simply loops `writePreparedVacancy`, so row contents match and
only contact row ids of untouched vacancies can differ.

Bulk paths keep the same trick on the phone while the desktop loops its
synchronous helpers: `vacancies.getFactsMany` reads many facts in one query per
chunk, `state.setVacancyStatusMany` writes a status to many vacancies with one
upsert per chunk while keeping their notes (used by bulk marks and their undo),
`ocr.applyContactTexts` updates many contact texts with one `CASE` update per
chunk, `ocr.upsertCaches` writes many OCR cache rows in one upsert per chunk,
and the capacitor `restoreTag` inserts all links and clears all tombstones in
batched statements. Each of these methods has the same contract on both
adapters and is covered by `tests/helpers/repository-contract.ts`; the phone
adapter's bridge-call counts are pinned by capacitor-specific tests.

## Android database

The Android app keeps its own independent database, `bobrbySQLite.db`, in the
SQLite plugin's private `databases/` folder (removed with the app); nothing is
synced with the desktop file. The schema and version numbers are the desktop
ones: `adapters/capacitor/migrations.ts` mirrors `MIGRATIONS` (`SCHEMA_SQL`
baseline plus the legacy `action_log` columns), writes a `VACUUM INTO` backup
under `<databases>/backups/` before changing a database that already holds
tables (through the `StoragePort` and the native `BobrbyStoragePlugin`), restores
it on any failed step or integrity check, and refuses a newer database with
`SchemaTooNewError`. A fresh Android database's `sqlite_master` equals the fresh
desktop one, and `CAPACITOR_SCHEMA_VERSION` is pinned to `SCHEMA_VERSION` by a
test. No table was added for Android reconciliation: a run left `running` by a
killed app is closed as `failed` with an `interrupted: …` note in
`sync_runs.error`, which the auto-sync rule recognises so it does not buy the
15-minute pause.

## Sync tables (schema version 2)

Migration 2 (`device-sync`) adds two tables and one column on both
platforms (`device-sync.md`):

- `tags.updated_at TEXT NOT NULL DEFAULT ''` — filled from `created_at` for
  older rows; `createTag`, `updateTag` and `restoreTag` write it on both
  adapters, and a tag rename writes a tombstone for the old `name_key`.
- `sync_tombstones(entity TEXT, key TEXT, deleted_at TEXT, PRIMARY KEY
  (entity, key))` — the newest deletion per entity key, written by
  `deleteTag`, `unhideEmployer`, a rename and detaching `setVacancyTag`, and
  cleared by the inverse action; it travels with the sync package.
- `sync_devices(id TEXT PRIMARY KEY, name TEXT, platform TEXT, token_hash TEXT,
  created_at TEXT, last_sync_at TEXT)` — paired devices; the desktop stores the
  token's SHA-256, the phone its own token, `last_sync_at` is null until the
  first exchange (which is how the phone knows to ask merge or replace).

`ownerUpdatedAt` of the sync inventory is the latest timestamp across
`vacancy_state`, `employer_hidden`, `tags`, `vacancy_tags` and
`sync_tombstones`.

## Tables

```sql
CREATE TABLE vacancies (
  id                INTEGER PRIMARY KEY,
  external_id       TEXT NOT NULL UNIQUE,      -- rec_id after "15_"
  url               TEXT NOT NULL,
  title             TEXT NOT NULL,
  description_html  TEXT NOT NULL,
  description_text  TEXT NOT NULL,
  salary_raw        TEXT,
  contact_name      TEXT,
  company           TEXT,
  company_url       TEXT,
  unp               TEXT,
  city              TEXT,
  published_raw     TEXT NOT NULL,             -- "9 декабря 15:26"
  published_at      TEXT NOT NULL,             -- ISO 8601, year inferred
  is_vip            INTEGER NOT NULL DEFAULT 0,
  first_seen_at     TEXT NOT NULL,
  last_seen_at      TEXT NOT NULL,
  removed_at        TEXT,                      -- set only by a fully successful sync
  content_hash      TEXT NOT NULL
);

CREATE TABLE vacancy_contacts (
  id                INTEGER PRIMARY KEY,
  vacancy_id        INTEGER NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL,             -- phone|email
  position          INTEGER NOT NULL DEFAULT 0,
  operator          TEXT,                      -- phone-image class, may be absent
  image_hash        TEXT NOT NULL,             -- joins ocr_cache
  value             TEXT,                      -- recognised, normalised
  value_raw         TEXT,                      -- OCR output before normalisation
  valid             INTEGER NOT NULL DEFAULT 0,
  UNIQUE (vacancy_id, kind, image_hash)
);

CREATE TABLE vacancy_state (
  vacancy_id        INTEGER PRIMARY KEY REFERENCES vacancies(id) ON DELETE CASCADE,
  status            TEXT NOT NULL DEFAULT 'none', -- none|favorite|responded|hidden
  note              TEXT,
  updated_at        TEXT NOT NULL
);

CREATE TABLE employer_hidden (
  unp               TEXT PRIMARY KEY,
  company           TEXT,
  created_at        TEXT NOT NULL
);

CREATE TABLE action_log (
  id                INTEGER PRIMARY KEY,
  created_at        TEXT NOT NULL,
  action            TEXT NOT NULL,             -- status|status-batch|hide-employer|unhide-employer|tag-delete
  vacancy_id        INTEGER REFERENCES vacancies(id) ON DELETE CASCADE,
  unp               TEXT,
  title             TEXT NOT NULL,             -- snapshot: the card's title, or the tag's name
  company           TEXT,
  prev_status       TEXT,                      -- status rows: what to put back
  next_status       TEXT,                      -- status rows: what the press set
  batch             TEXT,                      -- status-batch rows: [[vacancy_id, prev_status], …]
  tag_id            INTEGER,                   -- tag-delete rows: the deleted tag's id
  tag_json          TEXT                       -- tag-delete rows: {id, name, color, vacancyIds}
);

CREATE TABLE tags (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT NOT NULL,
  name_key          TEXT NOT NULL UNIQUE,      -- case- and ё-folded name, the duplicate rule
  color             TEXT NOT NULL,             -- palette key, never a hex value
  created_at        TEXT NOT NULL
);

CREATE TABLE vacancy_tags (
  vacancy_id        INTEGER NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
  tag_id            INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (vacancy_id, tag_id)
);

CREATE TABLE contact_images (
  image_hash        TEXT PRIMARY KEY,          -- sha256 of the PNG bytes, same key as ocr_cache
  bytes             BLOB NOT NULL,             -- the PNG itself, shown beside the recognised text
  created_at        TEXT NOT NULL
);

CREATE TABLE settings (
  key               TEXT PRIMARY KEY,
  value             TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE sync_runs (
  id                INTEGER PRIMARY KEY,
  pid               INTEGER,
  started_at        TEXT NOT NULL,
  heartbeat_at      TEXT NOT NULL,             -- last progress write, the lock key
  finished_at       TEXT,
  status            TEXT NOT NULL,             -- running|ok|partial|failed
  pages_total       INTEGER,
  pages_done        INTEGER NOT NULL DEFAULT 0,
  found             INTEGER NOT NULL DEFAULT 0,
  inserted          INTEGER NOT NULL DEFAULT 0,
  updated           INTEGER NOT NULL DEFAULT 0,
  archived          INTEGER NOT NULL DEFAULT 0,
  ocr_done          INTEGER NOT NULL DEFAULT 0,
  ocr_total         INTEGER NOT NULL DEFAULT 0,
  error             TEXT
);

CREATE TABLE ocr_cache (
  image_hash        TEXT NOT NULL,             -- sha256 of the PNG bytes
  engine            TEXT NOT NULL,             -- engine + preprocessing version
  kind              TEXT NOT NULL,             -- phone|email
  text              TEXT NOT NULL,
  valid             INTEGER NOT NULL,
  attempts          INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (image_hash, engine)
);

CREATE INDEX idx_vac_published ON vacancies(published_at DESC);
CREATE INDEX idx_vac_last_seen ON vacancies(last_seen_at DESC);
CREATE INDEX idx_vac_removed   ON vacancies(removed_at);
CREATE INDEX idx_contact_vac   ON vacancy_contacts(vacancy_id);
CREATE INDEX idx_contact_hash  ON vacancy_contacts(image_hash);
CREATE INDEX idx_vacancy_tags_tag ON vacancy_tags(tag_id);
-- one chip per tag, the way one chip per vacancy keeps its own unique indexes
CREATE UNIQUE INDEX idx_action_tag ON action_log(tag_id) WHERE tag_id IS NOT NULL;
```

Database settings: WAL mode, foreign keys on, `busy_timeout = 5000`.

## Schema versions and migrations

Every database carries its schema version in `PRAGMA user_version`, and
`MIGRATIONS` in `lib/migrations.ts` is the ordered list of steps. Version 1 is
the baseline: `SCHEMA_SQL` plus `migrateSchema` in `lib/schema.ts`, which adds
the columns older files lacked (`action_log.batch`, `tag_id`, `tag_json`). A
fresh file and any pre-versioning file (`user_version` 0) take that same path;
an already current file is opened with no work and no backup.

Each future schema change appends a new step `{version, name, up}` with the
next number and never edits a shipped step, so a database left years behind
walks all pending steps in order on one open. Each step runs in its own
`BEGIN IMMEDIATE` transaction that also bumps `user_version`; a second process
opening the same file waits for the lock and then sees the newer version.
`openDatabase` keeps its signature, and tests may pass their own `migrations`
list to exercise long chains.

Before a file that already has user tables is changed, `migrateDatabase` writes
a consistent copy with `VACUUM INTO` to
`<database folder>/backups/<name>-v<from>-to-v<to>-<stamp>.db` (e.g.
`app-v0-to-v1-2026-12-18T10-00-00-000Z.db`). Fresh empty files get no copy. If
the copy cannot be written, no migration runs. After every step
`PRAGMA integrity_check` must return `ok`; if a step or the check fails, the
backup is copied back over the database file (its `-wal`/`-shm` sidecars are
removed) and `MigrationError` names the backup and says the data was kept as it
was. Backups are never deleted automatically. A file whose `user_version` is
higher than this build knows (an older build started after an update) is
refused with `SchemaTooNewError` and left untouched. The crawl (`npm run sync`)
uses the same `openDatabase` call, so migrations run there too.

`settings` holds preferences that must be seen by more than one process:
`auto-sync-enabled` (`"1"`/`"0"`) is written by `setAutoSyncEnabled` in
`lib/settings.ts` and read by the list render and the sync control
(`lib/sync-control.ts`) — the crawl itself never reads it, because the decision
to start belongs to the page. A missing row means «on», so a fresh database
needs no seed.

`text-scale-percent` is the other one: a whole percent (`"110"`) written by
`setTextScalePercent` and read by `RootLayout` and both screens. Only the values
of `TEXT_SCALE_VALUES` (90, 95, … 150) are accepted; anything else — an old row,
a hand edit, `"107"` — is not something the slider writes, so `getTextScalePercent`
falls back to 100 % instead of stretching the page to the stored number.

`theme` is the saved palette id (`"light"`, `"dark-paper"`, `"graphite"`,
`"midnight"`, `"twilight"`, `"cocoa"`, `"sea-mist"`) written by `setTheme` and
read by `buildSidebar` for `RootLayout`, the static UI and the desktop window
background. An id outside `THEME_IDS` — an old row or a hand edit — is ignored by
`setTheme` and falls back to `light` when read, like an off-grid text size.


## Invariants

- **Owner data has its own table.** A sync only writes `vacancies` and
  `vacancy_contacts`, so a buggy upsert cannot erase a note or a status.
  Anything that reads a listing together with its mark joins `vacancy_state`.
- **The read model carries employer facts that are not stored.** `VacancySummary`
  exposes `unp`, `hiddenByEmployer` (the UNP is in `employer_hidden`) and
  `employerListings` (that employer's live listings visible in «Все»). All three
  are computed per query by `employerFacts` in `lib/repository.ts` — one grouped
  `COUNT(*)`, not one query per card — so hiding an employer needs no change to
  the vacancy rows.
- **Hiding is reversible and changes nothing in place.** `hideEmployer` inserts
  one `employer_hidden` row; `unhideEmployer` deletes it and returns the number
  of rows removed (0 when nothing was hidden, so a repeat press is harmless). A
  restored vacancy that was marked `hidden` keeps a harmless
  `status = 'none'` row in `vacancy_state`, which is the same as no mark.
- **One status per vacancy.** `none` is the absence of a mark; the list tabs map
  to `status = 'favorite'`, `'responded'`, `'hidden'`, and «Без метки» is
  `status = 'none'`. There is no combination of marks. A note lives beside the
  status, so a vacancy with a note but no mark still sits on «Без метки».
- **The undo strip remembers what it must put back.** `action_log` gets one row
  per change worth undoing, written by `applyStateCommand` in
  `core/use-cases/state-commands.ts` in the same transaction as the change
  itself (`recordAction` in `lib/action-log.ts` on the desktop). A
  status row keeps `prev_status` and `next_status`; an employer row carries the
  `unp` and the company name. Two partial unique indexes, on `vacancy_id` and on
  `unp`, make a second press on the same object replace its chip instead of
  stacking, and the table keeps twenty rows. `undoAction` in
  `core/use-cases/undo.ts` applies the inverse,
  deletes the chip and writes nothing, so only the strip's own press can undo an
  undo. Notes never enter the table; `title` and `company` are snapshots, so a
  chip still names what it named when it was made.
- **A batch is one chip.** A bulk mark writes a single row with `action =
  'status-batch'`, `vacancy_id` and `unp` NULL, `title` like «12 вакансий» and
  `next_status` the mark it wrote; `batch` holds `[[vacancy_id, prev_status],
  …]`. Recording it first deletes the single chips of every vacancy it touches,
  because their old state is gone and undoing one of them later would quietly
  undo the batch. `undoAction` puts each card back only while it still carries
  the status the batch wrote — a mark made after the batch is the owner's newer
  word and stays — and skips an id whose vacancy the crawl removed. The column
  came with the version 1 baseline migration in `lib/migrations.ts` (which
  calls `migrateSchema` in `lib/schema.ts` on pre-versioning files).
- **Tags are a second axis of owner data, many per vacancy.** `tags` is the
  dictionary (word, palette key) and `vacancy_tags` one row per link, so «all of
  these tags» is a `GROUP BY … HAVING COUNT(DISTINCT tag_id)` over an index rather
  than a string to parse. A sync writes neither table; `upsertVacancy` rewrites a
  card's contacts and leaves its tags alone. `name_key` is the case- and `ё`-folded
  name and carries the unique index, so «Доставка» and «доставка» are one tag;
  `AUTOINCREMENT` retires a deleted id, because the undo chip restores a tag by
  id and must never take over a newer tag that reused it.
- **A deleted tag is one undo chip.** A `tag-delete` row carries the tag's id in
  `tag_id` and its word, colour and vacant ids in `tag_json`; the partial unique
  index on `tag_id` keeps one chip per tag. The undo inserts the tag with its own
  id and reattaches the vacancies that still exist; a name taken again in the
  meantime makes the undo refuse (409) and keeps the chip.
- **Contacts are per image.** A card with four phone images yields four
  `vacancy_contacts` rows. Storing one number on the vacancy would silently drop
  the rest, and the numbers are the main value of the project.
- **`external_id` is the natural key.** It comes from `rec_id` on the card and
  is stable across syncs; the URL is derived from it.
- **`removed_at` only grows on a complete pass.** A sync that could not read
  every page finishes as `partial` and archives nothing.
- **`contact_images` keeps the picture, the cache keeps the reading.** A row is
  written once per image hash by `upsertVacancy`, only for a real data-URI PNG
  (`INSERT OR IGNORE`, so a re-crawl changes nothing). The detail page reads the
  bytes through `readContactImages` and shows them as a `data:` URL next to the
  recognised text, so a doubtful digit can be checked without opening the site.
  A vacancy collected before this table existed simply has no image until the
  next sync; the recognised text is still there.
- **`ocr_cache` is keyed by image bytes plus engine version.** Re-running the
  same image costs nothing; changing the preprocessing starts a new cache for
  the images that still need a reading. An entry with `valid = 0` is retried by
  later syncs until `attempts = 3`. The contacts decide first: an image whose
  `vacancy_contacts` rows all carry a non-empty `value` with `valid = 1` is not
  offered to OCR even without a cache row (contacts delivered by a device
  sync); any row with no value or `valid = 0` keeps it a candidate.
- **Recognised contact text survives a re-crawl.** `upsertVacancy` rewrites the
  contact rows of a card but carries `value`, `value_raw` and `valid` over from
  the matching `(kind, image_hash)`, so a sync — with or without `--no-ocr` —
  never throws away what the engine already read. The phone's batch write
  leaves a vacancy's contact rows untouched when the card's contact set, order
  and operators are unchanged, and carries the same fields over when it does
  rewrite them. The OCR pass finds those rows through `idx_contact_hash`.
- **`published_at` keeps the raw string beside it.** The site prints no year, so
  the inference rule (see `overview.md` §3) can be audited against
  `published_raw`.
