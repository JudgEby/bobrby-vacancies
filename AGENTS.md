# bobrby-vacancies — Agent Guide

A local, single-user bobr.by vacancy tracker: a detached Node crawl fills a
SQLite file, OCR reads contact images, and Next.js serves the UI. Nothing leaves
the machine.

Status: **Phase 11 done** (Android M1): shared `core/` and desktop
ports. Design: `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md`; code:
`docs/architecture/`; order: `docs/ROADMAP.md`.

## Workflow

Owner decisions (2026-12-09):

- **No ticket board.** Work starts from the owner's request, not from a tracker.
- **The build order is `docs/ROADMAP.md`.** First unchecked phase: plan,
  approval, execute, tick; next phase starts a new session.
- **No pull requests.** Commit to `develop` (push after tests, typecheck, review);
  `main` takes releases only; never force-push.
- **Releases** only on request: propose version and notes with
  install/update steps (`desktop.md` §Releases). Never bump version while
  working.
- Commits: English, Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`), no ticket keys.
- Replies in Russian; code, comments, docs in English; `README.md` is Russian.

## Commands

Verified on Node.js 22.15.0, npm 10.9.2:

| Command | What it does |
|---|---|
| `npm install` | install dependencies |
| `npm run dev` | start the app on http://localhost:3000 |
| `npm run build` | production build (also type-checks) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `vitest run`: units, crawl, screens |
| `npm run start` | serve a finished build |
| `npm run sync` | crawl and read contacts: exit 0 `ok`, 1 `partial`/`failed`, 2 locked |
| `npm run sync -- --no-ocr` | crawl without contact recognition (half a minute) |
| `npm run desktop:dev` | Electron window against `npm run dev` (server must be running) |
| `npm run desktop:build` | the Windows installer and the portable zip |

Tests use their own temp SQLite files, never `data/app.db`.

## Structure

| Path | Contents |
|---|---|
| `app/` | App Router: `layout.tsx` (the frame), `page.tsx` (the list), `vacancy/[id]/page.tsx` (the detail), `about/page.tsx` (the guide), `not-found.tsx`, `_components/` (sidebar, card, tags, …), `globals.css`, `api/` (list, state, tags, undo, sync, settings) |
| `core/` | shared platform-neutral code: `domain/`, `ports/`, `use-cases/` |
| `adapters/desktop/` | desktop ports: `repositories.ts`, `hash.ts`, `http.ts`, `ocr-engine.ts` |
| `lib/` | compatibility facades over core (`parser.ts`, `types.ts`, `ocr-validate.ts`, `tag-filter.ts`, `sync.ts`, `ocr.ts`), SQLite access (`schema.ts`, `migrations.ts`, `db.ts`, `repository.ts`, `sync-runs.ts`), screen helpers (`list-*.ts`, `detail-page.ts`, `sidebar.ts`, `tag-*.ts`, `selection.ts`, `bulk-mark.ts`, `undo-strip.ts`, `search.ts`, `scroll-anchor.ts`, `settings.ts`, `sync-*.ts`, `update-*.ts`, `links.ts`, `format.ts`, `text-scale.ts`, `action-*.ts`, `tab-membership.ts`, `tags.ts`) |
| `scripts/` | `sync.ts` (`npm run sync`), `release.mjs`; `desktop/` — build and dev launchers |
| `electron/` | desktop shell: `main.ts`, `window-state.ts`, `server.ts`, `port.ts`, `data-dir.ts`, `quit.ts`, `preload.ts`, `updater.ts`, `update-*.ts`; packaging: `electron-builder.yml`, `electron-builder.portable.yml` |
| `instrumentation.ts` | opens the database on server boot |
| `tests/` | `vitest` tests, `helpers/`, frozen pages in `fixtures/` |
| `README.md` | Russian user landing (screenshots in `docs/images/`) |
| `docs/development.md` | English developer guide (setup, commands, crawl) |
| `docs/architecture/` | what the code does, per topic |
| `docs/ROADMAP.md` | build order: one phase per session, with checks |
| `docs/desktop/` | Russian user guide |
| `data/` | SQLite file, caches and logs; git-ignored except `.gitkeep` |
| `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` | approved design and reasoning |

## Skills

Project rules say WHAT and WHEN; skills say HOW — invoke the named one at that
step.

| Step in this project | Skill | Limits here |
|---|---|---|
| a feature or a behaviour change is described | `brainstorming` | an agreed design, not code; do not start building until approved |
| a bug or an unexpected result appears | `systematic-debugging` | find the cause first; no fix before the cause is confirmed |
| a multi-step task is agreed | `writing-plans`, then `executing-plans` | the plan is a working file under `docs/superpowers/plans/`, git-ignored |
| code is written or fixed | `test-driven-development` | a failing test first, once a test runner exists |
| before saying "done" | `verification-before-completion` | run the commands from the Read Map row of the touched area |
| review before finishing | `requesting-code-review` | findings only; no PRs — changes land on `develop` |

Design specs and plans live in `docs/superpowers/`, git-ignored; they are not
project documentation.

## Gotchas

- **`examples/` holds the owner's browser saves** — leave them alone; tests use
  `tests/fixtures/`.
- **The site's traps are in `parser.md` §Fields.**
- **The site hides contacts on purpose.** OCR is best-effort; recognised contacts
  sit next to their image, labelled automatic.
- **The OCR model ships in `node_modules`**: no network after `npm install`.
- **`robots.txt`** allows listing pagination only; stay polite
  (`sync-pipeline.md` §Politeness).
- `data/` is git-ignored: never commit the database, a WAL file or OCR weights.

## Read Map

| Task | Read in docs/architecture/ | Start in code | Verify with |
|---|---|---|---|
| parse a card field, or the site markup changed | `overview.md` §3, `parser.md` | `lib/parser.ts`, `tests/fixtures/` | `npm test`, then `npm run typecheck` |
| change the crawl, retries, archiving or the run lock | `sync-pipeline.md` | `core/use-cases/sync.ts`, `lib/sync.ts` (`runSync`), `lib/sync-runs.ts`, `lib/repository.ts` (`archiveMissing`), `scripts/sync.ts` | `npm test` (`tests/sync.test.ts`, sync-runs and archival tests) |
| change the sync button, the progress bar or the auto-refresh rule | `sync-pipeline.md` (§Automatic refresh) | `lib/sync-control.ts`, `lib/sync-poll.ts`, `lib/sync-summary.ts`, `app/api/sync/` | `npm test` (the sync tests), `npm run build` |
| change OCR or contact validation | `sync-pipeline.md` §Contact recognition | `core/use-cases/ocr-pass.ts`, `adapters/desktop/ocr-engine.ts`, `lib/ocr.ts`, `core/domain/ocr-validate.ts`, `tests/fixtures/ocr-samples/` | `npm test` (the OCR tests), `npm run typecheck` |
| change a database field, table or index | `data-model.md` | `lib/schema.ts`, `lib/migrations.ts`, `lib/db.ts` | `npm test` (db, migrations, repository), `npm run build`, fresh and old databases |
| change the in-app updater or the update button | `desktop.md` §Updating, `ui-and-api.md` | `electron/updater.ts`, `preload.ts`, `lib/update-*.ts`, `app/_components/update-*.tsx` | `npm test`, `npm run typecheck`, `npm run build`, `npm run desktop:build` |
| change a tab or a query behind it | `data-model.md` (tabs), `ui-and-api.md` | `lib/repository.ts` | `npm test` (vacancy-tabs tests) |
| change a tab, the search, a card or the endless scroll | `ui-and-api.md` (List) | `app/page.tsx`, `app/_components/`, `lib/list-*.ts`, `lib/search.ts`, `lib/tab-membership.ts`, `app/api/list/route.ts` | `npm test` (list-page, list-paging, list-route, vacancy-feed), `npm run build`, browser check |
| change the frame, sidebar, settings or about page | `ui-and-api.md` (Frame and sidebar; About) | `app/layout.tsx`, `app/_components/sidebar.tsx`, `lib/sidebar.ts`, `lib/links.ts`, `app/about/page.tsx`, `app/globals.css` | `npm test` (sidebar, sidebar-view, root-layout, about-page), `npm run build`, browser check |
| change the detail page or its contact images | `ui-and-api.md` (Detail), `data-model.md` (`contact_images`) | `app/vacancy/[id]/page.tsx`, `lib/detail-page.ts`, `app/_components/vacancy-detail.tsx` | `npm test` (detail-page, vacancy-detail, contact-images), `npm run build`, `/vacancy/<id>`, bad id |
| change a mark, the note, hiding, restoring or undo | `ui-and-api.md`, `data-model.md` (hiding) | `lib/state.ts`, `lib/action-log.ts`, `app/api/undo/route.ts`, `app/_components/vacancy-note.tsx`, `app/_components/vacancy-actions.tsx`, `app/_components/undo-panel.tsx` | `npm test` (state, note, undo), `npm run build` |
| change the bulk selection, its bar or a batch mark | `ui-and-api.md` (Bulk selection), `data-model.md` (a batch is one chip) | `lib/selection.ts`, `lib/bulk-mark.ts`, `app/_components/bulk-bar.tsx`, `app/_components/vacancy-feed.tsx` | `npm test` (selection and bulk tests), `npm run build`, browser check |
| add or change a request between page and database | `ui-and-api.md` (Routes) | `app/api/state/route.ts`, `lib/state.ts` | `npm test` (state-route), `npm run typecheck` |
| change a tag, the tag filter, the dictionary or its undo | `data-model.md` (tags), `ui-and-api.md` (Tags) | `lib/tags.ts`, `lib/tag-filter.ts`, `lib/tag-commands.ts`, `lib/tag-client.ts`, `lib/tag-menu-placement.ts`, `app/_components/tag-*.tsx` | `npm test` (the tag tests), `npm run build`, browser check |
| start the next phase of the build | `ROADMAP.md` (first unchecked phase), then the topic file that phase names | — | the phase's own «Done when» checks |
| change the shared core, a port or a use case | `overview.md` §Shared core, `sync-pipeline.md` | `core/domain/`, `core/ports/`, `core/use-cases/` | `npx vitest run tests/core-boundary.test.ts tests/core-prepared-cards.test.ts tests/core-ocr-pass.test.ts tests/core-sync.test.ts`, `npm test` |
| change desktop ports or adapters | `data-model.md` (Repository ports), `sync-pipeline.md` | `adapters/desktop/` | `npm test` (desktop-repositories), `npm run typecheck` |
| change the desktop shell, packaging or data location | `desktop.md` | `electron/`, `scripts/desktop/`, `electron-builder*.yml`, `next.config.ts` | `npm test` (the electron tests), `npm run desktop:build`, smoke checklist |
| Anything not listed above | `overview.md` | — | — |

Start with the mapped files; read the code they point to, not all of
`docs/architecture/`.

## Docs Hygiene

- **`AGENTS.md` is a map, not a journal.** Put a change in the
  `docs/architecture/` file whose `Covers:` line names the code; add `Read when:`
  instead of growing this file. Limit: 12 000 chars; check after every edit:
  `python -c "print(len(open('AGENTS.md', encoding='utf-8').read()))"`.
- Code is truth; when docs and code disagree, fix the docs.
- Adding or removing a `docs/architecture/` file updates the Read Map
  immediately; never delete a stale file silently — propose removal.
- Do not document plans as facts: an absent feature is marked
  `Planned (not implemented)`, or left out.
- Definition of done: check changed code against `Covers:` lines; update or
  confirm it holds.
- Code references in `AGENTS.md` and `docs/architecture/` are a name plus its
  file — `HomePage` in `app/page.tsx`; an unnamed spot is the enclosing symbol
  plus what to look for. `path:line` is for chat replies, not repo files.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
