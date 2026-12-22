# bobrby-vacancies — Agent Guide

A local, single-user bobr.by vacancy tracker: a crawl fills a SQLite file, OCR
reads contact images; the shared screens run in an Electron window (static UI +
IPC) and a Capacitor Android shell (`android/`). Nothing leaves the machine.

Status: **Phase 18 done** (device sync: catalogue). Design:
`DESIGN_DOCUMENT_BOBRBY_VACANCIES.md`; code:
`docs/architecture/`; order: `docs/ROADMAP.md`.

## Workflow

Owner decisions (2026-12-09):

- **No ticket board.** Work starts from the owner's request.
- **The build order is `docs/ROADMAP.md`.** First unchecked phase: plan,
  approval, execute, tick; next phase starts a new session.
- **No pull requests.** Commit to `develop` (push after tests, typecheck, review);
  `main` takes releases only; never force-push.
- **Releases** only on request: propose version, notes and install/update
  steps (`desktop.md` §Releases); never bump the version while working.
- Commits: English, Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`), no ticket keys.
- Replies in Russian; code, comments, docs in English; `README.md` is Russian.

## Commands

Node 22.15.0, npm 10.9.2:

| Command | What it does |
|---|---|
| `npm install` | install deps |
| `npm run dev` | start the app on http://localhost:3000 |
| `npm run build` | production build (type-checks) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `vitest run`: units, crawl, screens |
| `npm run sync [-- --no-ocr]` | crawl and read contacts (`--no-ocr` skips OCR); exit 0 ok, 1 partial/failed, 2 locked |
| `npm run desktop:dev` | Electron window against `npm run dev` (needs `npm run dev`) |
| `npm run desktop:build` | Windows installer + portable zip |
| `npm run web:dev` / `web:preview` / `web:build` | static UI :5173/:4173 (`/api` -> :3000); build `build/web` |
| `npm run android:sync` / `android:debug` / `android:debug:install` / `android:release` | Android: assets, Cap sync, APK; debug:install = dev APK only |

Tests use temp SQLite files, never `data/app.db`.

## Structure

| Path | Contents |
|---|---|
| `app/` | Next App Router: `layout.tsx`, thin pages, `_components/`, `_data/`, `_ui/`, `globals.css`, `api/` |
| `web/` | static Vite SPA; `vite.config.mts` -> `build/web`; native boot `native.ts` |
| `core/` | shared platform-neutral code: `domain/`, `ports/`, `use-cases/` |
| `adapters/desktop/` | desktop ports: `repositories.ts`, `hash.ts`, `http.ts`, `ocr-engine.ts` |
| `adapters/capacitor/` | Android ports: SQLite, HTTP, hash, OCR, storage, updater, boot, device sync; shared client `adapters/shared/` |
| `lib/` | facades over core, SQLite/bridge tables, helpers (`search`, `settings`, `sync-*`, `update-*`, `desktop-bridge`) |
| `scripts/` | `sync.ts`, `release.mjs`, `web-assets.mjs`, `desktop/`, `android/` |
| `android/` | Capacitor project: Gradle build/signing, `BobrbyStoragePlugin`, `BobrbyUpdaterPlugin`; config in `capacitor.config.ts` |
| `electron/` | desktop shell: `main.ts`, `app-*.ts`, `ipc-backend.ts`, `preload.ts`, `packaged-better-sqlite3.ts`, `updater.ts`, `update-*.ts`, `device-sync-*`; `electron-builder*.yml` |
| `instrumentation.ts` | opens the database on server boot |
| `tests/` | `vitest` tests, `helpers/`, frozen pages in `fixtures/` |
| `README.md` | Russian user landing (screenshots in `docs/images/`) |
| `docs/development.md` | developer guide (setup, commands, crawl) |
| `docs/architecture/` | what the code does, per topic |
| `docs/ROADMAP.md` | build order: one phase per session, with checks |
| `docs/desktop/` | Russian user guide |
| `docs/android/` | Russian Android owner guide |
| `data/` | SQLite file, caches and logs; git-ignored except `.gitkeep` |
| `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` | approved design and reasoning |

## Skills

Rules say WHAT and WHEN; skills say HOW.

| Step in this project | Skill | Limits here |
|---|---|---|
| a feature or a behaviour change is described | `brainstorming` | agreed design only; no code before approval |
| a bug or an unexpected result appears | `systematic-debugging` | find the cause first; no fix before it is confirmed |
| a multi-step task is agreed | `writing-plans`, then `executing-plans` | plan in `docs/superpowers/plans/`, git-ignored |
| code is written or fixed | `test-driven-development` | failing test first |
| before saying "done" | `verification-before-completion` | run the Read Map row's commands |
| review before finishing | `requesting-code-review` | findings only; no PRs |

## Gotchas

- **`examples/` holds the owner's browser saves** — leave them; tests use `tests/fixtures/`.
- **Site quirks:** traps in `parser.md` §Fields; hidden contacts — OCR results sit by their image; `robots.txt` lists pagination only (`sync-pipeline.md` §Politeness).
- **The OCR model ships in `node_modules`**: no network after install.
- `data/` is git-ignored: never commit the database, a WAL file or OCR weights.
- **Phone installs: dev only.** Install only `by.bobrby.vacancies.dev` (`npm run android:debug:install`); never touch production `by.bobrby.vacancies` (`android.md`).

## Read Map

| Task | Read in docs/architecture/ | Start in code | Verify with |
|---|---|---|---|
| parse a card field, or the site markup changed | `overview.md` §3, `parser.md` | `lib/parser.ts`, `tests/fixtures/` | `npm test`, `npm run typecheck` |
| change the crawl, retries, archiving or the run lock | `sync-pipeline.md` | `core/use-cases/sync.ts`, `lib/sync.ts`, `lib/sync-runs.ts`, `lib/repository.ts`, `scripts/sync.ts` | `npm test` (sync and archival tests) |
| change the sync button, the progress bar or the auto-refresh rule | `sync-pipeline.md` (§Automatic refresh) | `core/domain/sync.ts`, `core/use-cases/sync-status.ts`, `lib/sync-*.ts`, `app/api/sync/` | `npm test` (the sync tests), `npm run build` |
| change OCR or contact validation | `sync-pipeline.md` §Contact recognition | `core/use-cases/ocr-pass.ts`, `adapters/desktop/ocr-engine.ts`, `core/domain/ocr-validate.ts`, `tests/fixtures/ocr-samples/` | `npm test` (the OCR tests) |
| change a database field, table or index | `data-model.md` | `lib/schema.ts`, `lib/migrations.ts`, `lib/db.ts` | `npm test` (db, migrations, repository), `npm run build`, old DB check |
| change the in-app updater or the update button | `desktop.md` §Updating, `android.md` §In-app updater | `electron/updater.ts`, `adapters/capacitor/updater*.ts`, `BobrbyUpdaterPlugin.java`, `lib/update-*.ts`, `app/_components/update-*.tsx` | `npm test`, `npm run build`, `desktop:build`, phone check |
| change a tab or a query behind it | `data-model.md` (tabs), `ui-and-api.md` | `lib/repository.ts` | `npm test` (vacancy-tabs tests) |
| change a tab, the search, a card or the endless scroll | `ui-and-api.md` (List) | `core/use-cases/list-page.ts`, `core/use-cases/list-window.ts`, `app/_components/`, `lib/search.ts`, `app/api/list/route.ts` | `npm test` (list-* tests), `npm run build`, browser check |
| change the frame, sidebar, settings or about page | `ui-and-api.md` (Frame and sidebar; About) | `core/use-cases/sidebar.ts`, `core/use-cases/sync-status.ts`, `app/layout.tsx`, `app/_components/sidebar.tsx`, `lib/first-run.ts`, `app/globals.css` | `npm test` (sidebar*, layout, about), `npm run build`, browser check |
| change the detail page or its contact images | `ui-and-api.md` (Detail), `data-model.md` (`contact_images`) | `core/use-cases/detail-page.ts`, `app/vacancy/[id]/page.tsx`, `app/_components/vacancy-detail.tsx` | `npm test` (detail-page, contact-images), `npm run build`, detail route check |
| change a mark, the note, hiding, restoring or undo | `ui-and-api.md`, `data-model.md` (hiding) | `core/use-cases/state-commands.ts`, `tag-commands.ts`, `undo.ts`, `app/api/undo/route.ts`, `app/_components/vacancy-note.tsx`, `vacancy-actions.tsx`, `undo-panel.tsx` | `npm test` (state, note, undo), `npm run build` |
| static UI, client data layer or phone layout | `ui-and-api.md` (Static web UI) | `web/`, `vite.config.mts`, `app/_data/`, `app/_ui/`, `app/globals.css` | `npm test`, `npm run web:build`, browser check |
| change the bulk selection, its bar or a batch mark | `ui-and-api.md` (Bulk selection), `data-model.md` (a batch is one chip) | `lib/selection.ts`, `lib/bulk-mark.ts`, `app/_components/bulk-bar.tsx`, `app/_components/vacancy-feed.tsx` | `npm test` (selection, bulk), `npm run build`, browser check |
| add or change a request between page and database | `ui-and-api.md` (Routes) | `app/api/state/route.ts`, `lib/repositories.ts`, `core/use-cases/` | `npm test` (state-route), `npm run typecheck` |
| change a tag, the tag filter, the dictionary or its undo | `data-model.md` (tags), `ui-and-api.md` (Tags) | `lib/tags.ts`, `lib/tag-filter.ts`, `lib/tag-commands.ts`, `lib/tag-client.ts`, `app/_components/tag-*.tsx` | `npm test` (tag tests), `npm run build`, browser check |
| start the next phase of the build | `ROADMAP.md` (first unchecked phase), then the topic file that phase names | — | the phase's own «Done when» checks |
| change the shared core, a port or a use case | `overview.md` §Shared core, `sync-pipeline.md` | `core/domain/`, `core/ports/`, `core/use-cases/` | `npm test` (core tests) |
| change desktop ports or adapters | `data-model.md` (Repository ports), `sync-pipeline.md` | `adapters/desktop/` | `npm test` (desktop-repositories), `npm run typecheck` |
| change the desktop shell, packaging or data location | `desktop.md` | `electron/`, `scripts/desktop/`, `electron-builder*.yml` | `npm test` (electron tests), `npm run desktop:build`, portable smoke |
| change the Android shell, adapters, OCR assets, updates or signing | `android.md` | `adapters/capacitor/`, `android/`, `scripts/web-assets.mjs`, `scripts/android/`, `web/src/native.ts` | `npm test`, `android:sync`, `android:debug`, phone check |
| change device sync (desktop ↔ Android) | `device-sync.md` | `core/domain/device-sync.ts`, `electron/device-sync-*.ts`, `adapters/capacitor/device-sync-*.ts` | `npm test` (device-sync tests), `npm run build`, phone check |
| Anything not listed above | `overview.md` | — | — |

Mapped files only.

## Docs Hygiene

- **`AGENTS.md` is a map, not a journal.** Put a change in the
  `docs/architecture/` file whose `Covers:` line names the code; add `Read when:`
  instead of growing this file. Limit: 12 000 chars — check after every edit:
  `python -c "print(len(open('AGENTS.md', encoding='utf-8').read()))"`.
- Code is truth; when docs and code disagree, fix the docs.
- Adding or removing a `docs/architecture/` file updates the Read Map
  immediately; never delete a stale file silently — propose removal.
- Do not document plans as facts: an absent feature is marked
  `Planned (not implemented)`, or left out.
- Definition of done: check changed code against `Covers:` lines; update or
  confirm it holds.
- Code references are a name plus its file (`HomePage` in `app/page.tsx`); an
  unnamed spot is the enclosing symbol plus what to look for; `path:line` is
  for chat only.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
