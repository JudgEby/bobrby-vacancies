# bobrby-vacancies — Agent Guide

A local, single-user tracker for the vacancies of `https://bobr.by/job/vacancy/`.
It collects every listing into a SQLite file, reads the phone numbers and e-mail
addresses the site draws as images, and keeps the owner's marks. Next.js
(App Router, TypeScript) serves the UI; a detached Node process does the crawl;
nothing leaves the machine.

Status: **Phase 10 done** — the roadmap is built; `npm test` covers it. The
design is `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md`; `docs/architecture/` says what
the code does; `docs/ROADMAP.md` is the order.

## Workflow

Owner decisions (2026-12-09):

- **No ticket board.** Work starts from the owner's request, not from a tracker.
- **The build order is `docs/ROADMAP.md`.** Take the first unchecked phase, plan
  it, get approval, execute, tick it; the next phase is a new session.
- **No pull requests.** Commit straight to `develop`; `main` takes only
  releases. Push `develop` after each task (tests, typecheck, review); never
  force-push.
- **Releases** only on request: propose version and notes with
  install/update steps (`desktop.md` §Releases). Never bump version while
  working.
- Commit messages in English, Conventional Commits
  (`feat:`, `fix:`, `docs:`, `chore:`); no ticket keys.
- Replies in Russian; code, comments, docs in English.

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
| `npm run desktop:dev` | the Electron window against `npm run dev` (needs the dev server running) |
| `npm run desktop:build` | the Windows installer and the portable zip |

Every test builds its own SQLite file in a temp directory: `npm test` never
touches `data/app.db`.

## Structure

| Path | Contents |
|---|---|
| `app/` | App Router: `layout.tsx` (the frame), `page.tsx` (the list), `vacancy/[id]/page.tsx` (the detail), `about/page.tsx` (the guide), `not-found.tsx`, `_components/` (sidebar, search-box, card, feed, detail, tags, bulk-bar, undo, sync, …), `globals.css`, `api/` (list, state, tags, undo, sync, settings) |
| `lib/` | shared code, one file per concern: `parser.ts`, `types.ts`, `schema.ts`, `db.ts`, `repository.ts`, `sync-runs.ts`, `sync.ts`, `ocr.ts`, `ocr-validate.ts`, `list-page.ts`, `list-paging.ts`, `scroll-anchor.ts`, `search.ts`, `tab-membership.ts`, `action-log.ts`, `action-label.ts`, `undo-strip.ts`, `detail-page.ts`, `sidebar.ts`, `selection.ts`, `bulk-mark.ts`, `tags.ts`, `tag-filter.ts`, `tag-commands.ts`, `tag-client.ts`, `tag-menu-placement.ts`, `links.ts`, `format.ts`, `settings.ts`, `text-scale.ts`, `sync-control.ts`, `sync-poll.ts`, `sync-summary.ts` |
| `scripts/` | `sync.ts` (`npm run sync`), `release.mjs`; `desktop/` — build and dev launchers |
| `electron/` | the desktop shell: `main.ts` (window, quit, menu), `window-state.ts` (saved place), `server.ts` (Next server), `port.ts`, `data-dir.ts`, `quit.ts`; packaging: `electron-builder.yml`, `electron-builder.portable.yml` |
| `instrumentation.ts` | opens the database when the Next.js server boots |
| `tests/` | `vitest` tests, their `helpers/`, and the frozen pages in `fixtures/` |
| `docs/architecture/` | what the code does, one topic per file |
| `docs/ROADMAP.md` | the build order: one phase per session, with acceptance checks |
| `docs/desktop/` | Russian desktop one-pager for users |
| `data/` | the SQLite file, its caches and logs; contents git-ignored except `.gitkeep` |
| `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` | approved design and reasoning |

## Skills

Project rules decide WHAT happens and WHEN; skills decide HOW — invoke the named
one at that step.

| Step in this project | Skill | Limits here |
|---|---|---|
| a feature or a behaviour change is described | `brainstorming` | the outcome is an agreed design, not code; do not start building until the owner approves |
| a bug or an unexpected result appears | `systematic-debugging` | find the cause first; no fix before the cause is confirmed |
| a multi-step task is agreed | `writing-plans`, then `executing-plans` | the plan is a working file under `docs/superpowers/plans/`, git-ignored |
| code is written or fixed | `test-driven-development` | a failing test first, once a test runner exists |
| before saying "done" | `verification-before-completion` | run the commands from the Read Map row of the touched area |
| review before finishing | `requesting-code-review` | findings only; no PRs — changes land on `develop` |

Design specs and plans are working files in `docs/superpowers/`, never
committed; they are not project documentation.

## Gotchas

- **`examples/` holds the owner's browser saves** — leave them alone; tests use
  `tests/fixtures/`.
- **The site's traps are in `parser.md` §Fields.**
- **The site hides contacts on purpose.** OCR is best-effort; every recognised
  contact is shown next to its image and labelled automatic.
- **The OCR model ships in `node_modules`**: no network after `npm install`.
- **`robots.txt`** allows listing pagination only; stay polite
  (`sync-pipeline.md` §Politeness).
- `data/` is git-ignored: never commit the database, a WAL file or OCR weights.

## Read Map

| Task | Read in docs/architecture/ | Start in code | Verify with |
|---|---|---|---|
| parse a card field, or the site markup changed | `overview.md` §3, `parser.md` | `lib/parser.ts`, `tests/fixtures/` | `npm test`, then `npm run typecheck` |
| change the crawl, retries, archiving or the run lock | `sync-pipeline.md` | `lib/sync.ts` (`runSync`), `lib/sync-runs.ts`, `lib/repository.ts` (`archiveMissing`), `scripts/sync.ts` | `npm test` (`tests/sync.test.ts`, sync-runs and archival tests) |
| change the sync button, the progress bar or the auto-refresh rule | `sync-pipeline.md` (§Automatic refresh) | `lib/sync-control.ts`, `lib/sync-poll.ts`, `lib/sync-summary.ts`, `app/api/sync/` | `npm test` (the sync tests), `npm run build` |
| change OCR or contact validation | `sync-pipeline.md` §Contact recognition | `lib/ocr.ts` (`runOcrPass`, `createEngine`), `lib/ocr-validate.ts`, `tests/fixtures/ocr-samples/` | `npm test` (the OCR tests), `npm run typecheck` |
| change a database field, table or index | `data-model.md` | `lib/schema.ts`, `lib/db.ts` | `npm test` (db and repository tests), `npm run build`, a fresh database is created and an old one keeps its data |
| change a tab or a query behind it | `data-model.md` (tabs), `ui-and-api.md` | `lib/repository.ts` | `npm test` (vacancy-tabs tests) |
| change a tab, the search, a card or the endless scroll | `ui-and-api.md` (List) | `app/page.tsx`, `app/_components/`, `lib/list-*.ts`, `lib/search.ts`, `lib/tab-membership.ts`, `app/api/list/route.ts` | `npm test` (list-page, list-paging, list-route, vacancy-feed), `npm run build`, check in the browser |
| change the frame, sidebar, settings or about page | `ui-and-api.md` (Frame and sidebar; About) | `app/layout.tsx`, `app/_components/sidebar.tsx`, `lib/sidebar.ts`, `lib/links.ts`, `app/about/page.tsx`, `app/globals.css` | `npm test` (sidebar, sidebar-view, root-layout, about-page), `npm run build`, check in the browser |
| change the detail page or its contact images | `ui-and-api.md` (Detail), `data-model.md` (`contact_images`) | `app/vacancy/[id]/page.tsx`, `lib/detail-page.ts`, `app/_components/vacancy-detail.tsx` | `npm test` (detail-page, vacancy-detail, contact-images), `npm run build`, `/vacancy/<id>` and a bad id in the browser |
| change a mark, the note, hiding, restoring or undo | `ui-and-api.md`, `data-model.md` (hiding) | `lib/state.ts`, `lib/action-log.ts`, `app/api/undo/route.ts`, `app/_components/vacancy-note.tsx`, `app/_components/vacancy-actions.tsx`, `app/_components/undo-panel.tsx` | `npm test` (state, note, undo), `npm run build` |
| change the bulk selection, its bar or a batch mark | `ui-and-api.md` (Bulk selection), `data-model.md` (a batch is one chip) | `lib/selection.ts`, `lib/bulk-mark.ts`, `app/_components/bulk-bar.tsx`, `app/_components/vacancy-feed.tsx` | `npm test` (selection and bulk tests), `npm run build`, check in the browser |
| add or change a request between page and database | `ui-and-api.md` (Routes) | `app/api/state/route.ts`, `lib/state.ts` | `npm test` (state-route), `npm run typecheck` |
| change a tag, the tag filter, the dictionary or its undo | `data-model.md` (tags), `ui-and-api.md` (Tags) | `lib/tags.ts`, `lib/tag-filter.ts`, `lib/tag-commands.ts`, `lib/tag-client.ts`, `lib/tag-menu-placement.ts`, `app/_components/tag-*.tsx` | `npm test` (the tag tests), `npm run build`, check in the browser |
| start the next phase of the build | `ROADMAP.md` (first unchecked phase), then the topic file that phase names | — | the phase's own «Done when» checks |
| change the desktop shell, packaging or data location | `desktop.md` | `electron/`, `scripts/desktop/`, `electron-builder*.yml`, `next.config.ts` | `npm test` (the electron tests), `npm run desktop:build`, the plan's smoke checklist |
| Anything not listed above | `overview.md` | — | — |

IMPORTANT: start with the files mapped to your task; read the code they point
to, never the whole `docs/architecture/` at once.

## Docs Hygiene

- **`AGENTS.md` is a map, not a journal.** A change belongs in the
  `docs/architecture/` file whose `Covers:` line names the code; add `Read when:`
  instead of growing this file. Limit: 12 000 characters without `\r`, checked
  after every edit with
  `python -c "print(len(open('AGENTS.md', encoding='utf-8').read()))"`. Crossing
  it moves details into their topic file in the same work.
- Code is the source of truth. When documentation and implemented code disagree,
  fix the documentation.
- A file added to or removed from `docs/architecture/` updates the Read Map
  immediately; never delete a stale file silently — propose removal.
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
