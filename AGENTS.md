# bobrby-vacancies — Agent Guide

A local, single-user tracker for the vacancies of `https://bobr.by/job/vacancy/`.
It collects every listing into a SQLite file, reads the phone numbers and e-mail
addresses that the site draws as images, and keeps the owner's marks: favourite,
answered with a note, not interesting. Next.js (App Router, TypeScript) serves
the UI; a detached Node process does the crawl; nothing leaves the machine.

Status: **Phase 10 done**. The whole roadmap is built and covered by
`npm test`: the parser, the database, the crawl, contact
recognition and the screens — list with its endless scroll, detail, marks,
notes and the sync panel. The approved design is
`DESIGN_DOCUMENT_BOBRBY_VACANCIES.md`; what the code does is in
`docs/architecture/`, the build order in `docs/ROADMAP.md`.

## Workflow

Owner decisions for this repository (2026-12-09):

- **No ticket board.** Work starts from the owner's request, not from a tracker.
- **The build order is `docs/ROADMAP.md`.** «приступаем к следующему пункту
  плана разработки» means: take the first unchecked phase, plan it, get
  approval, execute it, tick the box, stop — the next phase is a new session.
- **No pull requests.** Changes are committed to `main` directly.
- Commit locally as you work; **push only after the owner's explicit yes** for
  that push. Never force-push.
- Commit messages in English, Conventional Commits
  (`feat:`, `fix:`, `docs:`, `chore:`); tickets do not exist, so no ticket keys.
- Describe a change to the owner in Russian, in plain language; code, comments
  and documentation stay English.

## Commands

Verified on Node.js 22.15.0, npm 10.9.2:

| Command | What it does |
|---|---|
| `npm install` | install dependencies |
| `npm run dev` | start the app on http://localhost:3000 |
| `npm run build` | production build (also type-checks the app) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `vitest run`: every unit, the crawl and the screens |
| `npm run start` | serve a finished build |
| `npm run sync` | crawl the section and read the contact images into the database: exit 0 `ok`, 1 `partial`/`failed`, 2 locked |
| `npm run sync -- --no-ocr` | the same crawl without contact recognition (half a minute instead of minutes) |

Every test builds its own SQLite file in a temporary directory: `npm test` never
touches `data/app.db`.

## Structure

| Path | Contents |
|---|---|
| `app/` | App Router: `layout.tsx`, `page.tsx` (the list screen), `vacancy/[id]/page.tsx` (the detail), `not-found.tsx`, `_components/` (card, feed, detail, actions, copy, sync, text-size), `globals.css`, `icon.svg` (icon), `api/` (list, state, sync, settings) |
| `lib/` | shared code: `parser.ts`, `types.ts`, `schema.ts` (DDL), `db.ts` (opener), `repository.ts` (vacancies, marks, contact images), `sync-runs.ts` (runs and the lock), `sync.ts` (the crawl), `ocr.ts` (contact recognition and its cache), `ocr-validate.ts` (contact checks), `list-page.ts` (the list screen's data), `list-paging.ts` (page size and depth), `detail-page.ts` (the detail screen's data), `format.ts` (Russian dates), `settings.ts` (preferences), `text-scale.ts` (percent to root multiplier), `sync-control.ts` (auto-refresh rule, spawn), `sync-poll.ts` (status answers), `sync-summary.ts` (last-run line) |
| `scripts/` | `sync.ts`, the body of `npm run sync` |
| `instrumentation.ts` | opens the database when the Next.js server boots |
| `tests/` | `vitest` tests, their `helpers/`, and the frozen pages in `fixtures/` |
| `docs/architecture/` | what the code does, one topic per file |
| `docs/ROADMAP.md` | the build order: one phase per session, with acceptance checks |
| `data/` | the SQLite file, its caches and logs; contents git-ignored except `.gitkeep` |
| `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` | the approved design and its reasoning |

## Skills

Project rules decide WHAT happens and WHEN: approval, size of the work,
verification commands. Skills decide HOW each step is done. Following this file
never replaces a skill: if a skill named below is available in your session,
invoke it at that step.

| Step in this project | Skill | Limits here |
|---|---|---|
| a feature or a behaviour change is described | `brainstorming` | the outcome is an agreed design, not code; do not start building until the owner approves |
| a bug or an unexpected result appears | `systematic-debugging` | find the cause first; no fix before the cause is confirmed |
| a multi-step task is agreed | `writing-plans`, then `executing-plans` | the plan is a working file under `docs/superpowers/plans/`, git-ignored |
| code is written or fixed | `test-driven-development` | a failing test first, once a test runner exists |
| before saying "done" | `verification-before-completion` | run the commands from the Read Map row of the touched area |
| review before finishing | `requesting-code-review` | findings only; no PRs and no branches — changes land on `main` |

Skill artifacts (design specs, plans) are working files, not deferred work and
not project documentation: they live in `docs/superpowers/` and are never
committed.

## Gotchas

- **`examples/` holds the owner's browser saves** — both are page 2, with
  absolute links and `inited` classes. Leave them alone; the parser is tested
  against the frozen live copies in `tests/fixtures/` (live HTML has relative
  links and no `inited`).
- **Contact images use `src="data: image/png;base64,..."` with a space after
  `data:`.** A selector `[src^="data:image/png"]` silently matches nothing.
- **Page 1 holds 49 cards, later pages 50:** page 1's first slot is a promo
  banner. A document-wide `rec_id` count also catches an ad — see `parser.md`
  §Where each field comes from.
- **A card may carry several phone numbers** (11 of 49 cards on page 1 carry
  2–3, all inside one `li.card-simple__phones`). Never keep only the first.
- **VIP cards have no `a.obn__item-title`**; the title is in
  `a.obn__item_topsw_title`. `parser.md` §Fields lists every selector and trap.
- **The site hides contacts on purpose.** OCR is best-effort; every recognised
  contact is shown next to its image and labelled automatic.
- **The OCR model ships in `node_modules`** (`@tesseract.js-data/eng`), not in
  `data/tessdata/`: after `npm install` recognition needs no network. The
  recipe is in `sync-pipeline.md` §Contact recognition.
- **`robots.txt`** disallows the site's keyword search and some service filters;
  listing pagination is allowed. Keep one request at a time, 1.2 s apart.
- `data/` is git-ignored: never commit the database, a WAL file or OCR weights.

## Read Map

| Task | Read in docs/architecture/ | Start in code | Verify with |
|---|---|---|---|
| parse a card field, or the site markup changed | `overview.md` §3, `parser.md` | `lib/parser.ts`, `tests/fixtures/` | `npm test`, then `npm run typecheck` |
| change the crawl, retries, archiving or the run lock | `sync-pipeline.md` | `lib/sync.ts` (`runSync`), `lib/sync-runs.ts`, `lib/repository.ts` (`archiveMissing`), `scripts/sync.ts` | `npm test` (`tests/sync.test.ts`, sync-runs and archival tests) |
| change the sync button, the progress bar or the auto-refresh rule | `sync-pipeline.md` (§Automatic refresh) | `lib/sync-control.ts`, `lib/sync-poll.ts`, `lib/sync-summary.ts`, `app/api/sync/`, `app/_components/sync-panel.tsx` | `npm test` (sync-control, sync-poll, sync-routes, sync-summary, sync-panel), `npm run build` |
| change OCR or contact validation | `sync-pipeline.md` §Contact recognition | `lib/ocr.ts` (`runOcrPass`, `createEngine`), `lib/ocr-validate.ts`, `tests/fixtures/ocr-samples/` | `npm test` (`tests/ocr-samples.test.ts`, `tests/ocr-pass.test.ts`, `tests/ocr-validate.test.ts`), `npm run typecheck` |
| change a database field, table or index | `data-model.md` | `lib/schema.ts`, `lib/db.ts` | `npm test` (db and repository tests), `npm run build`, a fresh database is created and an old one keeps its data |
| change a tab or a query behind it | `data-model.md` (tabs), `ui-and-api.md` | `lib/repository.ts` (`listVacancies`, `getVacancy`) | `npm test` (vacancy-tabs tests) |
| change a tab, a card, the screen or the endless scroll | `ui-and-api.md` (List) | `app/page.tsx`, `app/_components/`, `lib/list-page.ts`, `lib/list-paging.ts`, `app/api/list/route.ts` | `npm test` (list-page, list-paging, list-route, vacancy-feed), `npm run build`, check in the browser |
| change the detail page or its contact images | `ui-and-api.md` (Detail), `data-model.md` (`contact_images`) | `app/vacancy/[id]/page.tsx`, `lib/detail-page.ts`, `app/_components/vacancy-detail.tsx`, `readContactImages` | `npm test` (detail-page, vacancy-detail, contact-images), `npm run build`, `/vacancy/<id>` and a bad id in the browser |
| change a mark, the note, hiding or restoring | `ui-and-api.md` (card actions, route), `data-model.md` (read model, hiding) | `lib/state.ts`, `app/api/state/route.ts`, `app/_components/vacancy-actions.tsx` | `npm test` (state-command, state-route, vacancy-card, vacancy-tabs tests), `npm run build` |
| add or change a request between page and database | `ui-and-api.md` (Routes) | `app/api/state/route.ts`, `lib/state.ts` | the route rejects a bad body with 400, `npm test` (state-route), `npm run typecheck` |
| start the next phase of the build | `ROADMAP.md` (first unchecked phase), then the topic file that phase names | — | the phase's own «Done when» checks |
| Anything not listed above | `overview.md` | — | — |

IMPORTANT: Start with the files mapped to your current task. If they are not
enough, read the code they point to — never load the entire
`docs/architecture/` folder at once.

## Docs Hygiene

- **`AGENTS.md` is a map, not a journal.** A change belongs in the
  `docs/architecture/` file whose `Covers:` line names the code it touches; add
  a `Read when:` line instead of growing this file. Limit: 12 000 characters
  without `\r`, checked after every edit with
  `python -c "print(len(open('AGENTS.md', encoding='utf-8').read()))"`. Crossing
  it moves details into their topic file in the same work.
- Code is the source of truth. When documentation and implemented code disagree,
  fix the documentation.
- A file added to or removed from `docs/architecture/` updates the Read Map
  immediately; do not delete a stale file silently — propose removal in the
  report.
- Do not document plans as facts: a feature that does not exist is marked
  `Planned (not implemented)`, or left out.
- Definition of done: compare the changed code with the `Covers:` lines of the
  files that mention it, and update the description — or confirm it still holds.
- Code references in `AGENTS.md` and `docs/architecture/` are a name plus its
  file — `HomePage` in `app/page.tsx`; a spot without its own name is the
  enclosing symbol plus a few words on what to look for. Line numbers shift with
  every edit above them; names survive and are found by search. The `path:line`
  format is for chat replies, not for files in the repo.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
