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

## After the roadmap

Ideas that are explicitly **not** in scope now, kept so they are not invented
back into the phases: salary filters, other sections of bobr.by, notifications,
multiple users. (Local word search inside the open tab was added after the
roadmap, on the owner's request of 2026-12-11.) Any of them starts as a new request from the
owner, not as a silent addition.
