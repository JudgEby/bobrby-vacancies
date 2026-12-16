# bobr.by Vacancy Tracker — Design

Date: 2026-12-09
Status: approved by the owner; implemented through Phase 8 (2026-12-10); the
documentation was reconciled with the code in Phase 9.

## 1. Intent

The owner looks for a job in Bobruisk and browses vacancies on
`https://bobr.by/job/vacancy/`. The site shows about 939 listings spread over 19 pages,
has no personal "saved / already answered / not interested" marks, and hides
phone numbers and e-mail addresses inside images, so they cannot be copied as
text.

This project is a local, single-user application that:

1. collects every vacancy of that section into a local database, so the owner
   can browse and search them in one list;
2. lets the owner mark each vacancy as favourite, answered (with a note) or not
   interesting, and keeps those marks forever;
3. recognises the phone numbers and e-mail addresses that the site draws as
   images, and shows the recognised text next to the picture;
4. refreshes itself daily, so new vacancies are visible without manual work.

The value is a personal job hunt pipeline: one screen where nothing is lost,
nothing already rejected comes back, and contacts are readable.

## 2. Goals

- One `npm run dev` starts everything a single user needs.
- One SQLite file holds all data; no database server, no Docker, no external
  service, no account.
- All vacancies of `https://bobr.by/job/vacancy/` are collected across every
  page, including VIP listings.
- Owner marks (favourite, answered with a note, not interested) survive every
  re-sync, including the case where the owner changes a mark while a sync runs.
- A vacancy that disappears from the site is kept as an archive entry with its
  full text, marks and note.
- Phone and e-mail text is readable for the owner for every listing that has
  them, including listings collected before the feature existed (nothing is
  re-downloaded to get it).

## 3. Non-goals

- No authentication, no multi-user support, no remote deployment. The app is
  bound to the owner's machine.
- No salary filter and no filter other than the status tabs and the search
  field. The search is local and works inside the open tab (owner decision,
  2026-12-11); the site's own keyword search stays off-limits (`robots.txt`).
- No collection of other sections (`/job/trebuyutsya-na-podrabotku/`,
  `/job/resume/`, the catalogue). Only `/job/vacancy/`.
- No outgoing actions on bobr.by: no applying, no messaging, no publishing.
- No notifications by e-mail, Telegram or desktop (not requested; may be a
  follow-up).
- No mobile layout work beyond "does not break".

## 4. Anti-goals (what would make this a failure even if it runs)

- Hammering bobr.by: many parallel requests, no delay, repeated full crawls per
  hour. The site is a local portal, not a scraping target.
- Losing owner data: any re-sync that clears a note, a status or an archive
  entry.
- Showing hidden vacancies in the default list, or resurrecting them after a
  re-sync.
- Silently marking everything as archived because one page failed to download
  (network hiccup, site maintenance).
- Two syncs running at the same time and duplicating rows.

## 5. Constraints and facts discovered

### 5.1 Source page

- URL: `https://bobr.by/job/vacancy/?page=N`, page 1 is
  `https://bobr.by/job/vacancy/`.
- 50 cards per page. Total count is printed by the site in
  `span.page_listing_counter` (939 on 2026-12-09; the number moves). The last page number must be
  derived from the pagination block, never hardcoded.
- Pagination block: `div.std__pagination_list.ajax_pager`, the last
  `a.std__pagination_item[data-page]` gives the highest page number.
- `robots.txt` disallows `/*/?kw=` (keyword search through the URL) and a few
  service filters; listing pagination `?page=N` is not disallowed. The app must
  not use the site's keyword search or any disallowed filter URL; search, if it
  ever happens, is local only.
- `examples/` holds two saved pages with their `_files` folders. Checked on
  2026-12-09: **both files are the same page** — the same 51 `rec_id` values,
  the same "active page 2" marker, the same total. The file named "1 страница"
  is therefore page 2 as well; there is no saved page 1.
- Pagination was re-verified with a live plain GET on 2026-12-09:
  `https://bobr.by/job/vacancy/?page=2` returns ordinary HTML with its own 50
  cards (different ids from the saved copy) and the canonical URL
  `?page=2`. The `ajax_pager` class is only how the site replaces the list in
  the browser; the plain link works, so the crawler does not need to imitate
  AJAX.
- Live HTML differs from the browser-save in two ways the parser must accept:
  links are relative (`/job/vacancy/3999764`, not `https://bobr.by/...`) and
  elements carry no `inited` class. Resolve every `href`/`src` against the page
  URL, and never depend on `inited`.

### 5.2 Card selectors (verified against both saved pages)

Card root: `div.obn__item` with attributes `rec_id="15_<external_id>"`,
`data-status="std"`, `data-vip="0|1"`. The `<external_id>` after the underscore
is the site's listing number and the natural key for de-duplication.

| Field | Selector | Notes |
|---|---|---|
| id | `div.obn__item[rec_id]` | `rec_id.split("_")[1]` |
| title | `a.obn__item-title` | VIP cards use `a.obn__item_topsw_title`; a trailing `<em>*</em>` is a site marker |
| url | `a.obn__item-title[href]` | `https://bobr.by/job/vacancy/<id>` |
| description | `div.obn__item-info-desc` | full text with `<br>`, all of it is in the list |
| salary | `li.obn__item-contacts-price p` | free text, e.g. `Зарплата: 1 500,00 руб. …` |
| contact name | `li.obn__item-contacts-name p` | e.g. `7 квадратов`, `Директор` |
| company | `li.obn__item-contacts-company a` | href to `/katalog/...` |
| unp | `li.obn__item-contacts-unp p` | `УНП: 790795900` |
| city | `div.obn__item_stdcity span` or `div.obn__item_vipcity span` | one of the two |
| is_vip | `data-vip="1"` on the card root | the `obn__item_vipwrapper` / `obn__item-vipcity` blocks agree with it on the 99 fixture cards |
| published | `div.obn__item-footer-date` | `9 декабря 15:26`, no year |
| phone images | `li.card-simple__phones .null-phone img` | one or more per card; the operator class on the wrapper is often absent (VIP cards) and is not limited to the four mobile operators |
| e-mail image | `li.obn__item-contacts-email img` | at most one |

The image `src` is written as `data: image/png;base64,...` — **with a space
after `data:`**. A `[src^="data:image/png"]` attribute selector does not match
it; select the `<img>` and test the payload, or use `[src*="base64,"]`.

Card count: a live page carries 50 cards, except that page 1 spends its first
slot on a promotional `div.obn__fullimage` and holds 49. Both saved pages carry
51 `rec_id` values (the cards, the promo block, an advertising side-bar link), so
the parser must select cards by the card root selector (`div.obn__item` inside
`div.page_listing_container`), never by `rec_id` across the whole document.

Consequences: a single pass over the list pages collects title, full text,
salary, contact name, company, UNP, city, date, the VIP mark and both contact
images. There is no need to open about 939 detail pages.

### 5.3 Contact images

Both images are rendered text, not captchas: phone is 140x28 px, e-mail is
280x26 px, black (phone) or blue (e-mail) text on white, no noise, no rotation.
Verified on 2026-12-09 by extracting samples from the saved page. Rough volume:
about 1 100 phone images and 700 e-mail images at about 939 listings.

### 5.4 Environment

Windows 10/11, Node.js 22.15.0 (has a built-in `node:sqlite`, but it is
experimental — the project uses `better-sqlite3` instead for a stable API and a
prebuilt binary), npm 10.9.2, no pnpm. The owner's working folder is
`W:\pets\bobrby-vacancies`; it is a git repository since Phase 1, with `data/`
contents and `node_modules/` ignored.

### 5.5 Language rules

All repository files (code, comments, docs, commit messages) are in English.
Only user-visible UI strings are Russian.

## 6. Approaches considered

### A. Next.js + SQLite file + a separate sync process (chosen)

The Next.js server renders the UI and exposes small API routes. Data lives in
`data/app.db` through `better-sqlite3`. The crawl is a standalone Node script
(`scripts/sync.ts`, run through `tsx`) started as a detached child process by
an API route. It writes its progress into a `sync_runs` table; the UI polls it
once a second and shows a progress bar. Auto-refresh is triggered by a page load
when the last completed run (`ok` or `partial`) is older than 12 hours.

Why chosen: exactly one command to start, no external services, and the crawl
cannot be killed by a Next.js hot reload or a closed browser tab. The cost is a
progress/lock table and one guard against concurrent runs — small for one user.

### B. Next.js + Prisma/Drizzle + sync started by a second command

Prisma or Drizzle brings typed queries and migrations, and the sync could be a
worker started by `concurrently`. Rejected: two processes to remember, Prisma
ships a large query engine and a code-generation step, and for a schema of this
size and one user the benefit does not pay for the ceremony.

### C. Everything in one process (crawl inside an API route / server action)

Rejected: a long crawl inside the web server dies on the first hot reload, blocks
request handling, has no natural place to report progress, and turns a boring
network timeout into a lost browser response.

## 7. Architecture

```
browser  ──>  Next.js (App Router, TypeScript)
                ├── page /                  list + tabs
                ├── page /vacancy/[id]      detail, note, status
                ├── API /api/state          marks and notes
                ├── API /api/sync           start a sync (spawn)
                ├── API /api/sync/status    progress for polling
                └── API /api/settings       the auto-refresh switch
                        │
                        ├── better-sqlite3 ──> data/app.db
                        │
                        └── spawn(detached) ──> scripts/sync.ts
                                                   ├── fetch 19 pages (cheerio)
                                                   ├── upsert vacancies
                                                   ├── OCR contact images (tesseract.js)
                                                   └── write sync_runs progress
```

Libraries: `next`, `react`, `better-sqlite3`, `cheerio`, `tesseract.js`,
`sharp` for image upscaling (fallback `jimp` if `sharp` cannot install on this
machine). Request validation is hand-written in `lib/state.ts`: four small
bodies did not justify a schema library.

## 8. Data model

`data/app.db`, WAL mode, foreign keys on.

```sql
CREATE TABLE vacancies (
  id                INTEGER PRIMARY KEY,
  external_id       TEXT NOT NULL UNIQUE,      -- rec_id after "15_"
  url               TEXT NOT NULL,
  title             TEXT NOT NULL,
  description_html  TEXT NOT NULL,
  description_text  TEXT NOT NULL,             -- tags stripped, entities decoded
  salary_raw        TEXT,                      -- free text from the card
  contact_name      TEXT,
  company           TEXT,
  company_url       TEXT,
  unp               TEXT,
  city              TEXT,
  published_raw     TEXT NOT NULL,             -- "9 декабря 15:26"
  published_at      TEXT NOT NULL,             -- ISO 8601 with the inferred year
  is_vip            INTEGER NOT NULL DEFAULT 0,
  first_seen_at     TEXT NOT NULL,
  last_seen_at      TEXT NOT NULL,
  removed_at        TEXT,                      -- set only by a fully successful sync
  content_hash      TEXT NOT NULL              -- detects edited listings
);

CREATE TABLE vacancy_contacts (
  id                INTEGER PRIMARY KEY,
  vacancy_id        INTEGER NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL,             -- phone|email
  position          INTEGER NOT NULL DEFAULT 0,-- order on the card
  operator          TEXT,                      -- phone-image class; may be absent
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

CREATE TABLE contact_images (
  image_hash        TEXT PRIMARY KEY,          -- sha256 of the PNG bytes
  bytes             BLOB NOT NULL,             -- the PNG, shown beside the recognised text
  created_at        TEXT NOT NULL
);

CREATE TABLE settings (
  key               TEXT PRIMARY KEY,          -- e.g. "auto-sync-enabled"
  value             TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE sync_runs (
  id                INTEGER PRIMARY KEY,
  pid               INTEGER,                   -- process that owns the run
  started_at        TEXT NOT NULL,
  heartbeat_at      TEXT NOT NULL,             -- last progress write; the lock key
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
  valid             INTEGER NOT NULL,          -- passed the format check
  attempts          INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (image_hash, engine)
);

CREATE INDEX idx_vac_published ON vacancies(published_at DESC);
CREATE INDEX idx_vac_last_seen ON vacancies(last_seen_at DESC);
CREATE INDEX idx_vac_removed   ON vacancies(removed_at);
CREATE INDEX idx_contact_vac    ON vacancy_contacts(vacancy_id);
CREATE INDEX idx_contact_hash   ON vacancy_contacts(image_hash);
```

Why contacts have their own table: a card can carry several phone numbers (6
of 50 cards in the saved page have two, one has four; the image class names the
operator). Storing one number on the vacancy would silently drop the rest, so
every image becomes one `vacancy_contacts` row, identified by its
`image_hash`.

Why `vacancy_state` is a separate table: a re-sync only touches `vacancies`
columns it owns (`title`, `description`, `last_seen_at`, …). Owner data
has its own table, so a buggy `upsert` cannot overwrite a note.

Why `external_id` and not `url`: the site's listing number is stable, readable,
and already used in the card's `rec_id`; the URL is derived from it.

`published_at` year inference: the site prints `9 декабря 15:26` without a year.
Use the current year, unless the resulting moment is in the future by more than
one day, then use the previous year. Store the raw string next to it so a wrong
inference can be spotted.

## 9. Sync behaviour

1. Take the lock: insert a `sync_runs` row with `status='running'` and a
   `heartbeat_at` equal to the start time. Every progress write updates
   `heartbeat_at`. If a `running` row exists and its heartbeat is younger than
   30 minutes, refuse with a clear message; if the heartbeat is older, the crawl
   is dead (a process number can be reused by another program, so a live PID
   alone proves nothing) — mark the row `failed` and take over.
2. Fetch page 1. Read `span.page_listing_counter` (expected total) and the last
   `data-page` from the pagination (expected pages). Log both.
3. Fetch pages 2..N with a fixed delay of 1200 ms between requests. On a network
   error or a non-200 answer retry up to 3 times with 2 s, 5 s and 10 s delays.
4. Parse each card, compute `content_hash`, and `upsert` by `external_id`:
   - new id → insert, `first_seen_at = last_seen_at = now`;
   - existing id → update site-owned columns, `last_seen_at = now`, clear
     `removed_at`;
   - `vacancy_state` is never touched here.
5. If every page was fetched and the number of collected cards is at least 90%
   of the counter from step 2, finish as `ok` and set `removed_at = now` for
   every row not seen in this run. Otherwise finish as `partial` and archive
   nothing.
6. OCR: collect every image whose cache entry is missing, plus every cached
   entry with `valid = 0` and `attempts < 3` (a bad recognition is retried by
   later syncs, so one unlucky pass does not freeze a wrong number forever).
   Run recognition in at most 2 workers, upsert `ocr_cache`, then write
   contacts onto their `vacancy_contacts` rows. A row is `valid` when it passes
   the format check; an invalid row is shown with its raw text and is retried
   by later syncs until 3 attempts are spent. The cache key carries the
   `engine` string, so changing the preprocessing invalidates every entry at
   once.
7. Write the counters into the `sync_runs` row and finish.

Auto-sync trigger: on a list page render, if the newest `ok` or `partial` run is
older than 12 hours, no run is active and the automatic refresh is switched on,
POST `/api/sync` from the client once the page is interactive. A finished run
buys a 15-minute pause before the next automatic one. Never trigger from a route
that can be hit multiple times per second.

The API route spawns `node --import tsx scripts/sync.ts` with `detached: true`,
`stdio` writing stderr to `data/sync.stderr.log`, and `child.unref()`, so a
dev-server restart does not kill the crawl. Progress is visible only through
`sync_runs`, which is why the table carries counters.

## 10. Contact recognition

- Extract `src` of the contact images, decode the base64 payload to PNG bytes.
- `image_hash = sha256(bytes)`. Look up `ocr_cache` first; a hit costs nothing.
- Preprocess with `sharp`: `median(3)` filter, x4 upscale with a
  nearest-neighbour kernel, greyscale, normalise, **no threshold**. The recipe
  was measured, not assumed: threshold variants scored 5/10 and 0/10 on ten
  reference images while this one scores 10/10 (see
  `docs/architecture/sync-pipeline.md`).
- Recognise with `tesseract.js`, language `eng`, `tessedit_char_whitelist`:
  - phone: `0123456789+()- `,
  - e-mail: `abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-`.
- Each image is recognised on its own and becomes one `vacancy_contacts` row;
  nothing is merged, so a card with four numbers keeps four rows.
- Validate each row:
  - phone: strip everything but digits and a leading `+`; accept `+375XXXXXXXXX`,
    `80XXXXXXXXX`, `375XXXXXXXXX`, or a 9-digit local number; store the
    normalised `+375` form when the country code is present.
  - e-mail: `^[^@\s]+@[^@\s]+\.[a-z]{2,}$` after lowercasing.
  - A row that fails validation keeps its `value_raw` and is shown as
    "распознано приблизительно".
- The vacancy page shows the original image next to the recognised text, and
  every contact has a copy button. Recognised text is marked as automatic
  ("распознано автоматически"), because a single wrong digit is possible.

## 11. Screens

### 11.1 List — `/`

Header: title, total count, «Обновить» button, the «Обновлять автоматически»
switch, a progress bar and a status line while a sync runs (`Собираем: 7 из 19
страниц`), and the last-run line with the details behind it.

Search field above the tabs: typing pauses 300 ms, then the list narrows to the
vacancies of the open tab where the word appears in the title, the company, the
contact name or the description (case-insensitive, `ё` as `е`, matches inside
longer words). The address carries it as `?tab=…&q=…&shown=…`; the tab counters
keep their sizes, «Найдено N по запросу «…» · Сбросить» sits right under the
field,
and an empty result offers «Поискать во вкладке „Все“». Switching tabs keeps the
word; cards and their back link keep it too.

Tabs with counters, in this order; `/` opens «Без метки»:

| Tab | Query |
|---|---|
| Без метки | `removed_at IS NULL` and status = none and `unp NOT IN employer_hidden` |
| Все | `removed_at IS NULL` and status ≠ hidden and `unp NOT IN employer_hidden` |
| Новые | Все + `first_seen_at` within the last 3 days; a `новое` badge on the card |
| Избранное | `status = 'favorite'` |
| Ответил | `status = 'responded'`; the note is visible on the card |
| Архивные | `removed_at IS NOT NULL` and status ≠ hidden |
| Скрытые | `status = 'hidden'` or `unp IN employer_hidden` |

Card: title (link to the site), company with a "скрыть работодателя" action,
salary, published date, VIP and "новое" badges, city, contact name,
every recognised phone number and e-mail, each with its own copy button,
first ~4 lines of the description
with expand, its tags (§11.4), and three actions: "В избранное" / "Ответил" /
"Не интересно".
Actions change state in place without reloading the list.

Vacancies that have been answered keep their place in "Все" until archived; the
status is visible as a small marker, so the owner can see at a glance what is
already handled.

### 11.2 Detail — `/vacancy/[id]`

Full description, all collected fields, original link, contact images with
recognised text, status switch, note textarea with debounced save, employer hide
action. A local vacancy (removed from the site) shows a banner "снято с сайта"
with the date.

### 11.3 Empty and error states

No vacancies yet → explain that the first sync is running and show progress.
Sync failed → the error text plus a retry button. No contact images → show
nothing rather than an empty block.

### 11.4 Tags

Tags are a second axis beside the mark: a vacancy may carry any number of them,
while the mark stays one. They answer «what kind of work is this» (доставка,
склад, вечерние смены) and never move a card between tabs.

- The card shows its tags between the description and the actions: coloured chips
  with a «×» and a quiet «+». The «+» opens the dictionary as checkboxes; a press
  toggles one tag and the menu stays open. Its last row creates a tag (a name and
  one of eight fixed colours) and puts it on that card. The detail page shows the
  same block before its actions.
- Under the tabs, the filter bar lists every tag the open tab uses with the
  number of its vacancies carrying it. A press selects or deselects a tag, the
  selection may hold several, and the switch «все выбранные / любой из них»
  decides whether a card must carry all of them or any. A third mode «без
  выбранных» excludes the selected tags. The first chip «без тэгов» with the
  tab's untagged count is a one-press toggle that shows the vacancies carrying
  no tag at all. «Сбросить» clears the selection. Switching tabs clears it too.
- The selection lives in the address (`?tags=…&tagsMode=…`, or `?tagsMode=untagged`
  alone), so a reload and a return from the detail page keep the filtered list;
  the search word and the tags narrow the same list together.
- The dictionary lives in the sidebar's settings: create with a colour, rename,
  recolour, and delete behind a confirmation that names how many vacancies lose
  the tag. A deleted tag is one chip in the undo strip and comes back with its
  colour and its vacancies.
- A tag's name is trimmed and capped at 30 characters; names differing only by
  case or `ё` are one tag.

## 12. Owner decisions already made

- Approach A (Next.js + SQLite + separate sync process).
- Variant A for contact recognition (`tesseract.js`, local, no cloud).
- Tabs only, no word/salary filters for now.
- Tabs: Без метки (the default), Все, Новые, Избранное, Ответил, Архивные, Скрытые.
- Automatic daily refresh, plus a manual button.
- A single status per vacancy (not a set of checkboxes); setting "ответил"
  removes it from "Избранное".
- Year in `published_at` is inferred by the "current year unless in the future"
  rule.
- UI in Russian, code and documentation in English.
- All phone numbers of a vacancy are stored and shown, not only the first one
  (owner decision, 2026-12-09).
- Automatic refresh counts a `partial` run as fresh and waits 15 minutes after a
  finished run before the next automatic one (owner decision, 2026-12-10); the
  switch «Обновлять автоматически» lives in the database (`settings`), so it
  survives a restart and is seen by both the page render and the spawn route.
- The header reports the last crawl — outcome, pages, found/inserted/updated,
  contacts and duration (owner decision, 2026-12-10).
- Search lives inside the open tab (owner decision, 2026-12-11, variant B of the
  three offered); it looks at the title, the company, the contact name and the
  description (variant A), and the list updates live after a 300 ms pause
  (variant A with debounce).
- `views` is not collected and has no database column: the live HTML leaves the
  counter empty and the site fills it with JavaScript (owner decision,
  2026-12-09).
- Parser fixtures are fresh copies of the live pages 1 and 2 under
  `tests/fixtures/` (49 and 50 cards, 99 ids); the browser saves in `examples/`
  stay untouched (owner decision, 2026-12-09).
- The note lives in its own block beside its text, between the contacts and the
  description, not among the status buttons: «+ добавить заметку» when there is
  none, the text with «Изменить» when there is; the editor opens on that spot
  with «Сохранить» and «Отмена» and writes only on the save press. The detail
  page shows the same block with a taller field (owner decision, 2026-12-11,
  replacing the 2026-12-09 autosaving toggle).
- Contact images are stored in the database (`contact_images`: one row per image
  hash) and shown on the detail page beside the recognised text, rather than
  re-fetched from the site on demand, so a doubtful digit can be checked offline
  and an archived vacancy keeps its pictures (owner decision, 2026-12-09).
- Hiding is reversible from the list: the «Скрытые» tab offers «вернуть» for a
  hidden vacancy and «вернуть работодателя» for every listing of a hidden
  employer (owner decision, 2026-12-09).
- «Не интересно» and «скрыть работодателя» are two separate actions. The
  employer action prints how many of that employer's live listings will
  disappear, e.g. «скрыть работодателя (10)», without a confirmation step, and
  is absent when the vacancy has no UNP (owner decision, 2026-12-09).

## 13. Left to the builder

- Exact file layout inside `app/`, component split, and whether to use server
  components with server actions or a small REST surface — the design only
  requires that marks are saved without a full page reload. **Decided in
  Phases 5–8:** server components render both pages, the client islands live in
  `app/_components/`, and the browser talks to four route handlers under
  `app/api/` (`state`, `sync`, `sync/status`, `settings`); every successful
  command calls `router.refresh()` instead of reloading the page.
- Styling approach (plain CSS modules or Tailwind) and the visual details.
  **Decided in Phase 5:** plain CSS in `app/globals.css`, no component library.
- Whether to initialise a git repository in `W:\pets\bobrby-vacancies`
  (recommended: yes, with `data/` and `node_modules/` ignored). **Decided in
  Phase 1:** yes, commits go to `main` directly; the database, logs, the OCR
  weights and `docs/superpowers/` are ignored.
- `sharp` vs `jimp`, and how the Tesseract English model is shipped
  (`@tesseract.js-data/eng` package or a `langPath` pointing to a local file).
  **Decided in Phase 4:** `sharp`, and the `@tesseract.js-data/eng` package
  (`langPath` points into `node_modules`). The preprocessing recipe was measured
  rather than assumed: median filter, x4 nearest-neighbour upscale, greyscale,
  normalise, no threshold, `4.0.0_best_int` model, single-line segmentation —
  10 of 10 reference images read exactly and every live contact validated
  (see `docs/architecture/sync-pipeline.md`).
- Migration strategy for the schema: one SQL file applied on boot with
  `CREATE TABLE IF NOT EXISTS` is enough for this project. **Decided in
  Phase 2:** the DDL lives in `lib/schema.ts`, is applied on every database
  open with `CREATE TABLE IF NOT EXISTS`, and no migration tool was added.
- Tests: the plan must cover at least the parser against the two saved pages,
  the date inference, phone/e-mail validation, the "partial sync archives
  nothing" rule and the "re-sync keeps owner marks" rule. **Decided across
  Phases 1–8:** `vitest`; `tests/parse-listing-page.test.ts` and
  `tests/parse-card.test.ts` cover the fixtures, `tests/published-date.test.ts`
  the year rule, `tests/ocr-validate.test.ts` the contact checks,
  `tests/sync.test.ts` the partial-run rule, `tests/repository.test.ts` the
  surviving marks, and the screen and route tests complete the set.

## 14. Risks

- **Selectors change.** The site is an old custom CMS; a redesign breaks the
  parser. Mitigation: all selectors live in one module, the parser fails loudly
  when a mandatory field is missing, and a `partial`/`failed` sync never
  archives or deletes anything.
- **Contacts stop being images in plain text.** Mitigation: OCR is a cache on
  top of the bytes; if the site changes the rendering, new listings fall back to
  showing the image, old recognised data stays.
- **OCR digit errors.** Mitigation: format validation, raw text kept, the
  original image always shown, "automatic" label.
- **Site rate limiting or a ban.** Mitigation: 1.2 s delay, one crawl per 12 h,
  retries with backoff, no parallel page fetches.
- **`better-sqlite3` or `sharp` has no prebuilt binary for this Node version.**
  Mitigation: both ship prebuilds for Node 22 on Windows; if an install fails,
  fall back to `jimp` for images and `node:sqlite` for the database (the schema
  and SQL stay the same).
- **Dev-server reload during a sync.** Mitigation: the sync is a detached child
  process, not a request handler.
