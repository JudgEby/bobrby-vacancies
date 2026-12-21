# Overview

Covers: repository root, `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md`, `examples/`,
`core/` and `adapters/desktop/` (the shared core and desktop ports; the Android
adapters in `adapters/capacitor/` are described in `android.md`).
Read when: starting any task, checking what the project is meant to do, or deciding whether a behaviour is agreed or invented.

Status: **Phase 16 done** — the roadmap is complete. The parser, the database
layer, the crawl (`lib/sync.ts` over `core/use-cases/sync.ts`), the contact
recognition (`lib/ocr.ts` over `core/use-cases/ocr-pass.ts`), the list and
detail screens and the sync routes with their progress bar are implemented and
covered by `npm test`; the screen commands and read models run as core use cases
over the async repositories; the same screens load from static Vite files
(`web/`) through the typed client data layer in `app/_data/`, run in the
packaged Electron app through its `app://` scheme and one IPC bridge
(`desktop.md`), and run as a standalone Android app inside a Capacitor shell
(`adapters/capacitor/`, `android/`) with its own SQLite database, in-process
crawl, offline OCR and in-app updater (`android.md`). The phone layout is part
of the shared CSS. The Phase 16 acceptance checks passed on the phone and the
PC against release 1.2.0; the Android owner guide is `docs/android/install-ru.md`.

## 1. Purpose

A local, single-user tracker for the vacancies of `https://bobr.by/job/vacancy/`.
The owner browses Bobruisk job listings there, but the site has no personal
marks, no "already answered" state, and hides phone numbers and e-mail addresses
inside images. This application collects every listing into a local SQLite file,
lets the owner mark listings as favourite, answered (with a note) or not
interesting, and reads the contact images with OCR so the numbers are copyable.

The approved design, with the reasoning and the rejected alternatives, is
`DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` in the repository root. It is the
authority on **why**; this folder is the authority on **what the code does**.

## 2. Scope

Goals:

- every vacancy of the section is collected, across all list pages;
- owner marks survive every re-sync, including a mark changed while a sync runs;
- a vacancy that disappears from the site stays in the archive with its text,
  marks and note;
- phone numbers and e-mail addresses are readable as text;
- one `npm run dev` starts everything, one SQLite file holds everything.

Non-goals (owner decisions, 2026-12-09):

- no authentication, no multi-user, no remote deployment;
- no word/salary filters — only status tabs;
- no other sections of the site (`/job/trebuyutsya-na-podrabotku/`,
  `/job/resume/`, the catalogue) — only `/job/vacancy/`;
- no outgoing actions on bobr.by.

## 3. The source site

Facts verified on 2026-12-09 against the live site and the saved pages in
`examples/`; the parser depends on all of them.

- List URL: `https://bobr.by/job/vacancy/?page=N`; page 1 is `/job/vacancy/`.
  A plain GET returns full HTML, so no AJAX emulation is needed even though the
  page carries an `ajax_pager` class.
- 50 cards per page. The total is printed in `span.page_listing_counter`; the
  highest page number comes from the highest `data-page` among
  `a.std__pagination_item` (prev/next links also carry `data-page`, so the last
  element in document order is not the answer). Neither number is hardcoded.
- `robots.txt` disallows `/*/?kw=` and some service filters. Pagination with
  `?page=N` is allowed. The site's own keyword search must not be used.
- Card root: `div.obn__item[rec_id]` inside `div.page_listing_container`, the id
  after the underscore in `rec_id="15_<id>"` is the stable key. The container
  scoping is not enough on its own: page 1 holds a promotional
  `div.obn__fullimage` with its own `rec_id`, and both pages carry an advertising
  side-bar link with `rec_id` outside the container.
- All display fields are inside the list card — title, full description,
  salary, contact name, company link, UNP, city, publication date, VIP mark and
  the contact images. Detail pages are not needed for collection. Views are not
  collected at all: the counter is empty in the live HTML (the site fills it with
  JavaScript) and the field is dropped (owner decision, 2026-12-09).
- VIP cards have no `a.obn__item-title`; their title lives in
  `a.obn__item_topsw_title`. A trailing `<em>*</em>` marks some listings and is
  not part of the title.
- Contact images are plain rendered text: phone 140x28 px, e-mail 280x26 px.
  Their `src` begins `data: image/png;base64,` **with a space after `data:`**,
  so an attribute selector with `^="data:image/png"` never matches.
- A card can carry several phone numbers inside one `li.card-simple__phones`; the
  wrapper class names the operator, but it is absent on VIP cards and is not
  limited to the four mobile operators (one live card carried `viber`). On live
  page 1, 11 of 49 cards carried 2–3 numbers.
- A live page carries 50 cards, except that page 1 spends its first slot on the
  promotional block and holds 49. Both saved pages have 51 `rec_id` values
  (cards, the promo block, the side-bar advertisement), so cards are selected by
  the card root inside `div.page_listing_container`, never by `rec_id` over the
  whole document.
- Live HTML uses relative links (`/job/vacancy/3999764`) and has no `inited`
  class; a browser-saved copy has absolute links and `inited`. Resolve every
  `href`/`src` against the page URL and never depend on `inited`.
- Dates are printed without a year (`9 декабря 15:26`). The year is inferred:
  current year, unless that lands more than a day in the future, then the
  previous year.

## 4. Decisions already taken

- Stack: Next.js (App Router, TypeScript) + SQLite file through
  `better-sqlite3`; the crawl is a separate detached Node process
  (`scripts/sync.ts`), not a request handler.
- OCR: `tesseract.js` locally with the `4.0.0_best_int` English model shipped by
  `@tesseract.js-data/eng`, images preprocessed with `sharp`; no cloud service.
  The recipe and its measurement are in `sync-pipeline.md` §Contact recognition.
- Status model: one status per vacancy (`none`, `favorite`, `responded`,
  `hidden`), not a set of checkboxes.
- Tabs: Без метки (the default), Все, Новые, Избранное, Ответил, Архивные, Скрытые.
- Daily automatic refresh plus a manual button.
- Views are not collected: the counter is filled by the site's JavaScript and the
  field is dropped from the model (2026-12-09).
- Every phone number is stored and shown, not only the first.
- UI strings in Russian; code, comments and documentation in English.

## 5. What this folder contains

| File | Topic |
|---|---|
| `overview.md` | this file: purpose, scope, source-site facts |
| `parser.md` | the card parser, its selectors, its failure rules and the fixtures |
| `data-model.md` | the SQLite schema and its invariants |
| `sync-pipeline.md` | crawling, archiving, the sync lock, OCR |
| `ui-and-api.md` | screens, tabs, and the routes the UI calls |

## 6. Shared core and ports

Android support starts with one copy of the rules. `core/` is platform-neutral
and imports no Node, Electron, Next, SQLite, `sharp` or `tesseract.js` modules:
`core/domain/` holds the pure parser, card preparation and hashes, contact
validation, tag filter, tag/search/tab/paging rules, Russian plural text,
shared models/errors/sync/settings/action-log types;
`core/ports/` defines the async repository contracts (`Repositories` and its
per-area repositories plus `transaction`), `HttpPort`, `HashPort` and
`OcrEngine`; `core/use-cases/` holds the crawl (`runSync`), the OCR pass
(`runOcrPass`), the screen commands (`applyStateCommand`, `applyTagCommand`,
`undoAction`) and the read models (`buildListPage`, `listWindow`,
`buildDetailPage`, `buildSidebar`, `buildSyncStatus`), injected with those
ports.

`adapters/desktop/` implements the ports with `better-sqlite3`, `node:crypto`,
Node `fetch`, `sharp` and `tesseract.js`. Repository calls join one promise
queue, and a transaction holds that queue while its `BEGIN IMMEDIATE` commits or
rolls back. `lib/repositories.ts` hands the pages and routes the desktop
repositories for the process's open database; the `lib/` modules are
compatibility facades for names the screens and tests still import. Schema,
migrations and the desktop database path are unchanged.

`adapters/capacitor/` implements the same ports on the phone: the SQLite plugin
driver, the repository adapter (same contract suite, row parity tested against
the desktop adapter), `CapacitorHttp`, WebCrypto SHA-256, the WASM OCR engine,
the storage port, an in-process `AppDataClient`, the native updater bridge and
the boot/reconciliation sequence (`android.md`). The in-process client itself
lives in `adapters/shared/app-client.ts` and is shared with the Electron main
process (`electron/app-backend.ts` serves it over IPC); `adapters/capacitor/boot.ts`
creates that client with its in-process crawl controller, while the desktop
side still launches a detached crawl child. The renderer's desktop IPC client is
`app/_data/desktop-client.ts` with the contract in `lib/desktop-bridge.ts`, and
the Electron shell loads the static UI through `electron/app-protocol.ts`.
`core/use-cases/reconcile.ts` and the `interrupted: ` rule in
`core/domain/sync.ts` are shared: a run closed by startup reconciliation is
`failed` and does not buy the 15-minute auto-sync pause; `core/ports/storage.ts`
and `core/domain/migrations.ts` hold the file-migration port and the shared
migration errors.
