# Overview

Covers: repository root, `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md`, `examples/`.
Read when: starting any task, checking what the project is meant to do, or deciding whether a behaviour is agreed or invented.

Status: **skeleton phase** — `app/` holds a placeholder Next.js page, none of the
collection, storage or marking described below exists in code yet. Every section
that describes behaviour marks it `Planned (not implemented)` until the ticket
that builds it lands.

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
  highest page number comes from the last `.std__pagination_item[data-page]`.
  Neither number is hardcoded.
- `robots.txt` disallows `/*/?kw=` and some service filters. Pagination with
  `?page=N` is allowed. The site's own keyword search must not be used.
- Card root: `div.obn__item[rec_id]`, the id after the underscore in
  `rec_id="15_<id>"` is the stable key.
- All display fields are inside the list card — title, full description,
  salary, contact name, company link, UNP, city, publication date, views, VIP
  mark, and the contact images. Detail pages are not needed for collection.
- Contact images are plain rendered text: phone 140x28 px, e-mail 280x26 px.
  Their `src` begins `data: image/png;base64,` **with a space after `data:`**,
  so an attribute selector with `^="data:image/png"` never matches.
- A card can carry several phone numbers; the image wrapper class names the
  operator (`velcom`, `mts`, `life`, `btc`). In the saved page 6 of 50 cards had
  two numbers and one had four.
- A page carries 50 cards but the saved copy has 51 `rec_id` values, because a
  promotional block outside the list repeats the attribute. Select cards by the
  card root inside `div.page_listing_container`, never by `rec_id` over the
  whole document.
- Live HTML uses relative links (`/job/vacancy/3999764`) and has no `inited`
  class; a browser-saved copy has absolute links and `inited`. Resolve every
  `href`/`src` against the page URL and never depend on `inited`.
- Dates are printed without a year (`9 декабря 15:26`). The year is inferred:
  current year, unless that lands in the future, then the previous year.

## 4. Decisions already taken

- Stack: Next.js (App Router, TypeScript) + SQLite file through
  `better-sqlite3`; the crawl is a separate detached Node process
  (`scripts/sync.mjs`), not a request handler.
- OCR: `tesseract.js` locally, English model, image preprocessed with `sharp`
  (fallback `jimp`); no cloud service.
- Status model: one status per vacancy (`none`, `favorite`, `responded`,
  `hidden`), not a set of checkboxes.
- Tabs: Все, Новые, Избранное, Ответил, Архивные, Скрытые.
- Daily automatic refresh plus a manual button.
- Every phone number is stored and shown, not only the first.
- UI strings in Russian; code, comments and documentation in English.

## 5. What this folder contains

| File | Topic |
|---|---|
| `overview.md` | this file: purpose, scope, source-site facts |
| `data-model.md` | the SQLite schema and its invariants |
| `sync-pipeline.md` | crawling, archiving, the sync lock, OCR |
| `ui-and-api.md` | screens, tabs, and the routes the UI calls |
