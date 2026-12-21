# Development Roadmap

The order in which this project gets built. One phase per session.

**How to use it.** The owner starts a session with «приступаем к следующему
пункту плана разработки». The agent then:

1. reads `AGENTS.md` and this file;
2. takes the **first phase whose box is unchecked**;
3. writes that phase's detailed task plan with the `writing-plans` skill into
   `docs/superpowers/plans/YYYY-MM-DD-phase-N-<name>.md` (git-ignored), shows it
   to the owner and waits for approval;
4. executes it with the `executing-plans` skill, test first;
5. runs the phase's **Done when** checks, ticks the box here, updates
   `docs/architecture/` where the code changed, and commits and pushes to
   `develop`;
6. stops. The next phase starts in a new session, never in the same one.

A phase that turns out bigger than one session is split in its detailed plan;
the roadmap keeps the phase and its acceptance checks unchanged.

Rule of thumb: a phase ends with something the owner can see or run, and with
`npm run build` and `npm test` green.

---

## Phase 1 — Fixtures and the card parser

- [x] **Goal:** a tested function that turns one saved list page into structured
  vacancy records.
- **Build:**
  - `tests/fixtures/page-1.html` and `page-2.html`: fresh copies of the live
    pages 1 and 2, downloaded once and stored under stable ASCII names (the
    files in `examples/` are both page 2 and keep Cyrillic names — leave them
    alone, they are the owner's originals).
  - Test runner: `vitest` (`npm test`).
  - `lib/parser.ts` exporting `parseListingPage(html: string, baseUrl: string):
    { totalCount: number; lastPage: number; cards: VacancyCard[] }` and
    `parseCard(el, baseUrl): VacancyCard`.
  - `parsePublishedDate(raw: string, now: Date): Date` with the year-inference
    rule.
  - Fixtures go through the parser: 50 cards, every field of the first card,
    a card with several phones, the `data: image/png` space, relative links,
    and the promotional block that must not become a card.
- **Done when:** `npm test` passes; the parser finds 49 cards on page 1 (its head
  slot is a promo banner) and 50 on page 2, 99 distinct ids across the two, and
  the banner never becomes a vacancy.
- **Depends on:** nothing (skeleton exists).

## Phase 2 — Database and repositories

- [x] **Goal:** the SQLite file with the agreed schema, and the functions the
  rest of the app uses to read and write it.
- **Build:**
  - `better-sqlite3`; `lib/db.ts` opens `data/app.db` (path overridable by an
    env var for tests), sets WAL and foreign keys, applies `lib/schema.ts` on
    first start.
  - `lib/repository.ts`: `upsertVacancy`, `archiveMissing`, `setVacancyState`,
    `hideEmployer`, `listVacancies(tab)`, `getVacancy`, and the `sync_runs`
    helpers.
  - Tests on a temporary database file: an upsert twice does not duplicate, a
    state change survives a re-upsert, the tab queries return what the design
    says.
- **Done when:** `npm test` passes; deleting `data/app.db` and starting the app
  recreates it.
- **Depends on:** Phase 1 (types).

## Phase 3 — The sync process

- [x] **Goal:** one command fills the database from the live site, safely.
- **Build:**
  - `tsx` to run TypeScript scripts; `scripts/sync.ts`.
  - Pagination read from the page, 1200 ms delay, three retries with backoff,
    upsert by `external_id`, `sync_runs` counters, lock with `pid` and the
    30-minute stale takeover.
  - Archiving only on a complete pass; the 90% tolerance rule for `partial`.
  - Tests: a local HTTP server serves the fixtures, one page failing makes the
    run `partial` and archives nothing, a second concurrent run is refused.
- **Done when:** a real run against the live site finishes `ok` with roughly
  the number of vacancies printed on the site, and `npm test` passes.
- **Depends on:** Phase 2.

## Phase 4 — Contact recognition

- [x] **Goal:** phone numbers and e-mail addresses are text in the database.
- **Build:**
  - `sharp` (fallback `jimp`), `tesseract.js`, English model shipped locally
    (`@tesseract.js-data/eng`).
  - `lib/ocr.ts`: decode the base64 image, upscale x4, greyscale, threshold,
    recognise with a per-kind whitelist, validate, write `ocr_cache` and
    `vacancy_contacts`.
  - Retry rule for invalid entries (until three attempts), cache keyed by
    image hash and engine version.
  - Tests: validators; recognition of a few samples extracted from the
    fixtures; the cache hit path does not call the engine again.
- **Done when:** a sync fills contacts for the fixture samples and for a live
  page, and the recognised phones look like `+375…`.
- **Depends on:** Phase 3.

## Phase 5 — The list screen

- [x] **Goal:** the owner can browse everything collected, by tab.
- **Build:**
  - `/` reads the database on the server; tabs via a query parameter; counters
    on every tab; the card component from the design (title, company, salary,
    date, badges, contacts, description excerpt with expand).
  - Visual style from `app/globals.css`; no component library.
  - Empty state while the first sync runs, error state for a failed run.
- **Done when:** `npm run build` passes and every tab shows the right subset of
  a seeded database.
- **Depends on:** Phase 2; Phase 3 for real data.

## Phase 6 — Marks and notes

- [x] **Goal:** the owner's decisions are stored and visible.
- **Build:**
  - `POST /api/state` with body validation; statuses favourite / responded /
    hidden; hiding an employer by UNP; the note field.
  - Buttons on the card update in place without a reload.
  - Tests: a mark survives a re-sync; the same employer's other listings
    disappear from «Все» after hiding it.
- **Done when:** the checks above pass by hand on a real database, and
  `npm test` is green.
- **Depends on:** Phase 5.

## Phase 7 — The detail page

- [x] **Goal:** one vacancy, in full, with its note.
- **Build:** `/vacancy/[id]` — full description, all fields, original link,
  contact images next to recognised text, status switch, note editor that saves
  after a pause, «снято с сайта» banner for archived rows.
- **Done when:** a note typed on the page is still there after a reload and
  after a re-sync.
- **Depends on:** Phase 6.

## Phase 8 — Automatic refresh and progress

- [x] **Goal:** the data stays fresh without the owner thinking about it.
- **Build:**
  - `POST /api/sync` spawns the detached process; `GET /api/sync/status`
    returns the current run; the list polls it once a second and shows a
    progress bar.
  - Auto-start when the last `ok` run is older than 12 hours; never more than
    one run at a time; a retry button after a failure.
- **Done when:** pressing «Обновить» shows progress while the crawl runs, a
  dev-server restart does not kill the crawl, and a second press during a run
  is refused with a clear message.
- **Depends on:** Phase 3, Phase 5.

## Phase 9 — Owner guide and docs review

- [x] **Goal:** the owner can run it a month later without help, and the docs
  match the code.
- **Build:** `README.md` becomes a short owner guide (install, run, where the
  database lives, what each tab means, what to do when the site changes);
  every `Covers:` line and Read Map row is checked against the code; stale
  statements fixed; the design document's decision list updated if anything
  changed on the way.
- **Done when:** a fresh clone plus `npm install && npm run dev` works from the
  README alone, and no document claims something the code does not do.
- **Depends on:** Phases 1–8.

---

## Phase 10 — A light list

- [x] **Goal:** the list screen stays fast however many vacancies the database holds.
- **Build:** the server renders 60 cards; `VacancyFeed` appends further pages as
  the owner scrolls and keeps the depth in `?shown=`; `GET /api/list` serves one
  page; without JavaScript a link pages the list.
- **Done when:** `/` with `?tab=all` ships about 350 KB instead of 5.25 MB on the
  owner's database, scrolling reaches the last card without a button, a reload
  keeps the depth, and the page still pages with JavaScript turned off.
- **Depends on:** Phase 5.

---

## Phase 11 — Android milestone 1: shared core and ports

- [x] **Goal:** one platform-neutral core with async ports, while the desktop app
  keeps working on `better-sqlite3`.
- **Build:** `core/domain/` (pure rules, shared types, card preparation and
  hashes), `core/ports/` (async repository contracts with `transaction`,
  `HttpPort`, `HashPort`, `OcrEngine`), `core/use-cases/sync.ts` and
  `core/use-cases/ocr-pass.ts`; `adapters/desktop/` (SQLite, Node hash/HTTP,
  tesseract engine); `lib/` compatibility facades. Shared repository contract
  suite in `tests/helpers/repository-contract.ts`; core tests on in-memory fake
  ports; boundary test that `core/` imports no platform modules.
- **Done when:** core tests pass without Electron, Next.js or a real database
  (`npx vitest run tests/core-boundary.test.ts tests/core-prepared-cards.test.ts
  tests/core-ocr-pass.test.ts tests/core-sync.test.ts`); `npm test`,
  `npm run typecheck` and `npm run build` pass.
- **Depends on:** Phase 10, Android design milestone 1.

## Phase 12 — Android milestone 2: application layer on desktop

- [x] **Goal:** the desktop screens and API routes run through the shared core.
- **Build:** move screen action commands (marks, notes, tags, undo, bulk marks)
  and list/detail read models into core use cases; Next API routes become thin
  adapters over the async repositories; `app/` components call the core through
  those routes. The desktop adapters remain `better-sqlite3`.
- **Done when:** the Windows app works through the shared core with no
  regressions; `npm test` and `npm run typecheck` are green.
- **Depends on:** Phase 11.

## Phase 13 — Android milestone 3: static UI

- [x] **Goal:** the same React screens load from static files without the Next
  server, and the layout works on a phone screen.
- **Build:** Vite 8 static build with hash-routed React Router; API calls go
  through a client data layer over the core; phone layout pass for the frame,
  cards, detail page, tags and undo strip.
- **Done when:** the UI loads from static files without the Next server; all
  screens and states work in a browser; phone-width checks pass.
- **Depends on:** Phase 12.

## Phase 14 — Android milestone 4: Capacitor shell and platform adapters

- [x] **Goal:** a working Android app with its own SQLite database.
- **Build:** Android project in the repo; `@capacitor-community/sqlite` adapter
  implementing the shared repository contracts (contract tests pass on both
  adapters); Capacitor HTTP for bobr.by; OCR with `tesseract.js` WASM and the
  bundled `eng` model; storage and pause/resume reconciliation; startup
  recovery of an interrupted run; signed debug/release APK build on the PC.
- **Done when:** contract tests pass on both adapters; an APK on the owner's
  phone runs the full tracker: first crawl, refresh, marks, tags, search, detail
  page and OCR.
- **Depends on:** Phase 13.

## Phase 15 — Android milestone 5: desktop switch and releases

- [x] **Goal:** both platforms ship from one core and one release pipeline.
- **Build:** if milestone 3 moved the UI off Next, Electron loads the static
  build behind IPC; `scripts/release.mjs` also builds and attaches the signed APK;
  Android in-app updater checks `releases/latest`, verifies the digest and opens
  the system installer; Windows installer and zip still build.
- **Done when:** a Windows update installs over the previous version keeping
  its data; an APK update installs over an older APK keeping data; the update
  dialog works on the phone.
- **Depends on:** Phase 14.

## Phase 16 — Android milestone 6: stabilisation and docs

- [x] **Goal:** every acceptance check passes and the documentation matches the
  Android build.
- **Build:** run the design's acceptance checklist on phone and PC; update
  `docs/architecture/`, `README.md` and the Russian owner guides.
- **Done when:** every acceptance check passes; docs match the code.
- **Depends on:** Phase 15.

---

## Phase 17 — Device sync: the owner's layer

- [x] **Goal:** the desktop app and the Android app share marks, notes, tags,
  hidden employers and the stubs they belong to over the home Wi-Fi.
- **Build:** schema version 2 (`sync_tombstones`, `sync_devices`,
  `tags.updated_at`); merge rules in `core/domain/device-sync.ts` with the
  port and use case; desktop and Capacitor repositories on one contract;
  Electron HTTP receiver and UDP discovery; Android client, discovery plugin
  and a shared sync screen; first-sync choice to merge or replace one base
  with the other. Design: `docs/superpowers/specs/2026-12-21-device-sync-design.md`
  (git-ignored).
- **Done when:** a paired phone and PC exchange owner data both ways after
  the phone checklist in the plan, the first-sync merge-or-replace choice
  works, and `npm test`, `npm run typecheck`, `npm run build` are green.
- **Depends on:** Phase 16.

## Phase 18 — Device sync: the catalogue

- [ ] **Goal:** a device that lacks vacancies, contacts, contact images or
  OCR readings receives only those from the other device.
- **Build:** the same protocol extended with full vacancy rows, contacts,
  contact images and `ocr_cache`, missing rows only; progress on the screen;
  replacement also covers the catalogue.
- **Done when:** a fresh phone receives the desktop catalogue over the home
  Wi-Fi without crawling, and the phone checklist passes.
- **Depends on:** Phase 17.

---

## After the roadmap

Ideas that are explicitly **not** in scope now, kept so they are not invented
back into the phases: salary filters, other sections of bobr.by, notifications,
multiple users. (Local word search inside the open tab was added after the
roadmap, on the owner's request of 2026-12-11.) Any of them starts as a new request from the
owner, not as a silent addition.
