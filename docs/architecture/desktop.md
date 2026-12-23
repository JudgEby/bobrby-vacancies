# Desktop application

Covers: `electron/` (`main.ts`, `app-protocol.ts`, `app-backend.ts`,
`ipc-backend.ts`, `packaged-better-sqlite3.ts`, `data-dir.ts`, `diagnostics.ts`,
`url.ts`, `window-state.ts`, `updater.ts`, `update-download.ts`,
`update-stage.ts`, `update-helper.ts`, `preload.ts`), `scripts/desktop/`
(the build, dev, prune and packaged smoke scripts), `scripts/release.mjs`,
`scripts/android/collect-apk.mjs`, `electron-builder.yml`,
`electron-builder.portable.yml`, the `NEXT_PUBLIC_APP_VERSION` entry in
`next.config.ts`, the first-run branch in `app/page.tsx`, the version line and
update control in `app/_components/sidebar.tsx`, `lib/update-*.ts`,
`electron/device-sync-server.ts`, `electron/device-sync-discovery.ts`,
`electron/device-sync-controller.ts` and `lib/device-sync-types.ts` (`device-sync.md`).
Read when: changing the window, the startup sequence, where user data lives,
the installer, the portable build, the release command, the in-app updater,
or the crawl's packaging.
Design: `docs/superpowers/specs/2026-12-11-electron-desktop-design.md`
(working file, not committed).

## What it is

The shared React screens, the shared core and the shared database layer,
packaged in an Electron window and shipped as a Windows program. The window
loads the static UI build through the app's own `app://` scheme, and the main
process serves the screens over one IPC bridge using the same use cases and
SQLite database as before. The user installs it or unpacks a zip and runs
`Bobrby Vacancies.exe`; there is no terminal, no Node.js and no GitHub account
on that machine. Every copy is independent: its own crawl, its own OCR, its own
SQLite file.

Supported systems: Windows 10 and 11, 64-bit. The configs build Windows only;
macOS and Linux are a separate, later step that needs those systems to build
and test the result.

## Processes

```
Bobrby Vacancies.exe (Electron main)
├─ opens the SQLite database and answers window.bobrbyApp over one IPC channel
├─ window: BrowserWindow → app://bobrby/index.html (static build from resources/web)
└─ crawl child (`resources/sync/sync.cjs`), only while a crawl runs
```

- One instance: `app.requestSingleInstanceLock()`; a second launch focuses the
  first window.
- The packaged main process resolves the data folder, opens that database
  (the same migrations and desktop repositories as the Next server used to),
  creates `createDesktopBackend()` (`electron/app-backend.ts`) and registers
  one `app:invoke` handler plus the updater handlers. The renderer's
  `createDesktopAppDataClient()` (`app/_data/desktop-client.ts`) talks to it
  through `window.bobrbyApp`; only the app window's sender is accepted.
- The static UI is served through `registerSchemesAsPrivileged` + `protocol.handle`
  (`electron/app-protocol.ts`): `app://bobrby/...` maps onto
  `resources/web/index.html` and its assets, refusing traversal and every
  foreign scheme or host. Relative Vite assets and hash routes work as on the
  web; there is no local HTTP server, no port and no Next standalone process.
- Development (`npm run desktop:dev`) keeps the old shape: `BOBRBY_DEV_URL`
  loads the Next dev server on http://localhost:3000 with no preload, so the UI
  uses its HTTP client and a browser/driver can still open the same screens.
- Closing the window quits: `before-quit` asks the backend whether a crawl holds
  the sync lock and, if so, shows a confirmation. On confirm it calls
  `backend.cancelCrawl()` (`cancelSync` stops the crawl child and closes its
  `sync_runs` row), then closes the database handle and quits; on «Отмена» the
  window comes back, even if the user had already closed it.
- No tray icon and no work that outlives the window, except the detached update
  helper (see `## Updating`). In the packaged app the window loads
  `preload.cjs` beside `main.cjs`, which exposes `window.bobrbyUpdater` (the six
  updater methods) and `window.bobrbyApp` (the single `invoke` call);
  development has no preload.
- The window's `backgroundColor` — the colour behind the page before it paints
  — is the saved theme's paper colour from `themePaper` (`lib/theme.ts`); the
  saved palette is read from the `theme` settings row (`THEME_KEY`) at start,
  and development uses the light paper. The static UI itself restores the theme
  from `localStorage` (`web/index.html`) and then takes it from the sidebar.
- Window place and size: the `close` event saves `getNormalBounds()` and
  `isMaximized()` to `window.json` beside the database (`data\window.json` for
  a portable copy, `%APPDATA%\BobrbyVacancies\window.json` for the installer;
  development uses Electron's `userData`). On the next start
  `electron/window-state.ts` keeps a saved place that still overlaps some
  monitor's work area by at least 120×60 px, clamping the window fully onto the
  monitor it overlaps most and its size to that monitor's work area (never
  below the minimum 900×600, even on a smaller screen). A saved window whose
  monitor is gone keeps its saved size and maximized flag but is centred on
  the primary monitor; with no usable save — a missing, damaged or unwritable
  file — the window opens centred at the default 1180×820 on the primary
  monitor. Read and write errors are swallowed, so a read-only folder never
  blocks closing.
- A start failure (for example a broken migration) shows «Не удалось запустить
  программу» with the short error line and «Повторить»/«Закрыть»; retrying
  closes any half-open database handle and starts again.

## Device sync receiver

The packaged app hosts the phone receiver in the Electron main process
(`createDeviceSyncController` in `electron/device-sync-controller.ts`); there
is no Next server behind it. The controller starts an HTTP server on an
ephemeral port and the UDP discovery responder (`device-sync-discovery.ts`)
only while the window's «Синхронизация» screen is open, and closes both on
«Отменить», on window close and before quit (`main.ts`). `app-backend.ts`
passes the controller to `createDesktopIpcHandler`, which answers the
`deviceSync.*` bridge commands (`lib/device-sync-types.ts`). Protocol, merge
rules and the pending-replace confirmation are in `device-sync.md`.

## Where the data lives

| Build | Folder |
|---|---|
| installer | `%APPDATA%\BobrbyVacancies\app.db` |
| portable | `data\app.db` next to the exe |
| development / `npm run sync` | `data/app.db` under the repository |

`resolveDataDir()` in `lib/db.ts` reads `BOBRBY_DATA_DIR`, which the Electron
main process sets from `resolveAppDataDir()` in `electron/data-dir.ts` before
opening the database itself. A `portable.marker` file next to the exe switches
the folder to `data\` beside it; only the portable build carries that file
(`extraFiles` in `electron-builder.portable.yml`). `BOBRBY_DB_PATH` still wins
over both and is how the tests point at their own files. The main process
creates the backend with `createDesktopBackend()` (`electron/app-backend.ts`),
the same shared in-process client the Android app uses, so the screens cross
one IPC channel instead of HTTP.

The installer is per-user (`nsis.perMachine: false`, one-click), so it needs no
administrator rights, and `deleteAppDataOnUninstall: false` keeps the database
when the program is uninstalled.

## The crawl inside the package

`scripts/desktop/build.mjs` bundles `scripts/sync.ts` into
`build/desktop/sync/sync.cjs` and installs the crawl's own dependency tree into
the same folder (`better-sqlite3`, `cheerio`, `sharp`, `tesseract.js`,
`@tesseract.js-data/eng` and their closure). The bundle goes into the app as
`resources/sync`, and `BOBRBY_SYNC_ENTRY` tells `buildSyncSpawn()` to run it
with `ELECTRON_RUN_AS_NODE=1`.

The dependency folder is named `deps`, not `node_modules`: the packager's app
filter (`!node_modules/**`) also strips `extraResources`, so a tree under that
name disappears from the package. Node finds it through `NODE_PATH`. The crawl
child gets `sync/deps` from `buildSyncSpawn()`, which prepends the `deps` folder
beside the bundle (`resources/sync/deps`) to the inherited `NODE_PATH`.

The app package itself has no `node_modules`; the main process needs SQLite for
its repositories and reuses the same `sync/deps` tree. `build.mjs` bundles
`electron/main.ts` with esbuild's `alias` pointing `better-sqlite3` at
`electron/packaged-better-sqlite3.ts`: that shim puts `resources/sync/deps` on
`NODE_PATH`, calls `Module._initPaths()` (Node reads `NODE_PATH` only at
startup) and requires `better-sqlite3` from there, so its sibling dependencies
such as `bindings` resolve too. Development resolves `better-sqlite3` from the
repository's `node_modules` because `scripts/desktop/dev.mjs` marks it
external.

The separate tree is deliberate: it keeps the main process and the crawl off a
second install and keeps the crawl's own `require.resolve` layout for
`@tesseract.js-data/eng` (`lib/ocr.ts`). The price is one `npm install` per
release build.

The crawl bundle is CommonJS. `lib/ocr.ts` calls
`createRequire(import.meta.url)`, which does not exist in CommonJS output, so
the build defines `import.meta.url` from `__filename` with an esbuild banner
and fails if `import.meta` survives in the bundle. Without it the child dies
before writing a run row and the panel only says «процесс завершился, не
сообщив о себе».

## The empty database guarantee

The installer must ship an empty database, and the owner's real one must never
be inside a package. `build.mjs` fails if any `.db`, `.db-wal` or `.db-shm`
file is found under the staged static web folder, and `checkUnpacked` checks the
packaged `resources/web` again. There is no Next standalone trace any more, so
the old `data/` leak path is gone too. The packaged app creates its own empty
database in the user's data folder on first launch.

## Building

| Command | What it does |
|---|---|
| `npm run desktop:dev` | bundles the main process and opens it against `npm run dev` on <http://localhost:3000> |
| `npm run desktop:build` | static web build + crawl bundle + the NSIS installer and the portable zip into `build/desktop/release` |

`build/` is git-ignored. `asar` is off: native modules, the Tesseract worker
and the language data stay ordinary files, which removes a class of
"works in dev, breaks when packaged" bugs.

`build.mjs` runs `npm run web:build`, copies `build/web` to `build/desktop/web`
and refuses a missing `index.html` or database files; both electron-builder
configs put that folder into the package as `resources/web`. It installs the
crawl's dependency tree (`better-sqlite3`, `cheerio`, `sharp`, `tesseract.js`,
`@tesseract.js-data/eng` and their closure), renames `node_modules` to `deps`
and trims it with `pruneDeps` (`scripts/desktop/prune.mjs`): the unused
`@tesseract.js-data/eng/4.0.0` model, the wasm fallback `@img/sharp-wasm32`,
`better-sqlite3`'s `deps/`, `src/`, `binding.gyp`, every prebuild except
`${platform}-${arch}.node`, and in `tesseract.js-core` every file except the
three non-LSTM cores (`.js` and `.wasm` each), its `index.js` entry point and
package metadata. Those three are the ones tesseract.js 7.0.0's node worker
loads: it passes a boolean where `getCore` compares numeric OEM constants, so
the comparison never matches and the LSTM cores are never asked for (see the
comment in `prune.mjs` before upgrading either package). `missingRequired`
fails the build before packing if a needed file is gone — including the `.node`
binary and the `libvips` library under the crawl's
`@img/sharp-<platform>-<arch>/lib` — and both electron-builder configs set
`electronLanguages: [ru, en]`, which keeps only `ru.pak`, `en-US.pak` and
`en-GB.pak`.

The main process bundle uses the `better-sqlite3` shim alias, and the preload
bundle stays plain; both are built by esbuild with `external: ["electron"]`.
After packaging, `build.mjs` checks `release/win-unpacked` (locales, `main.cjs`,
`preload.cjs`, `resources/web/index.html`, `resources/sync/sync.cjs`, no
`resources/next`, the pruned files are absent, no database files in web) and
runs the OCR smoke test: `scripts/desktop/smoke-ocr.ts` bundled as
`smoke-ocr.cjs` into a temporary folder outside the repository (so its imports
cannot fall back to the project's `node_modules`), executed by
`Bobrby Vacancies.exe` with `ELECTRON_RUN_AS_NODE=1` and `NODE_PATH` pointing at
the packaged `sync/deps`, as the crawl gets it; the folder is removed afterwards.
It opens an in-memory SQLite database, parses HTML with cheerio and recognises
`tests/fixtures/ocr-samples/phone-01.png` as `+375296319585`. A second smoke,
`scripts/desktop/smoke-main.ts` bundled with the same `better-sqlite3` alias and
run as `ELECTRON_RUN_AS_NODE=1` with `NODE_PATH` cleared, opens `:memory:` and
proves the shim itself adds `resources/sync/deps` and rebuilds Node's lookup
paths at runtime.

The icon is rendered from `app/icon.svg` with sharp at build time. The version
comes from `package.json` and reaches the UI through
`NEXT_PUBLIC_APP_VERSION` (see `lib/version.ts`). Neither electron-builder
config lists `next` resources any more. `desktop:dev` bundles the preload too,
but development creates the window without it.

## Unsigned builds

There is no code-signing certificate. Windows SmartScreen shows «Windows
protected your PC»; the user presses «Подробнее» → «Выполнить в любом случае».
The Russian one-pager for the people who receive the program is
`docs/desktop/install-ru.md`.

## Releases

Development lands on `develop`, which is pushed to GitHub after every finished
task; `main` carries only releases. A release starts on the owner's request: the
agent proposes the next SemVer version (`major.minor.patch`: new features bump
minor, fixes bump patch, a ready milestone may jump to `1.0.0`) and the Russian
release notes, and after the owner confirms both runs
`npm run release -- <version> --notes <file> [--platforms windows|android|windows,android]`
(`scripts/release.mjs`). `--platforms` names the platforms the release is built
for; omitted means both, and an empty, unknown or `--platforms=<value>` (equals)
value stops the command before any git change (`platformsArg` accepts only the
separate `--platforms <value>` form). The version number stays shared by both platforms; a platform
left out of a release simply keeps its previous version until its next release.
A first release may keep the version already in `package.json` without a
separate bump commit.

`scripts/release.mjs` fetches `origin` and checks the branch is `develop`, the
tree is clean, `main` and `origin/main` are ancestors of `develop` (so moving
and pushing `main` never drops a release), `main` is not checked out in another
worktree, and any existing tag for this version points at `HEAD` (a retry after
a failed build resumes instead of failing on the tag); `parseVersion`,
`checkNextVersion`, `parsePlatforms`, `preflightErrors`, `releaseSteps`,
`missingSigningFor` and `run` are covered by `tests/release.test.ts`. Before any
git change it checks the four `BOBRBY_ANDROID_*` signing variables are present
when the release includes Android (`missingSigningFor`; `missingAndroidSigning`
names only the missing ones; values are never printed; a Windows-only release
needs none of them). It then runs `npm test` and `npm run typecheck`, and for a
new version writes it into `package.json` (and `package-lock.json` when present)
and commits `chore: release <version>` on `develop`. Next it moves `main` to
that commit, tags `v<version>`, and builds only the chosen platforms: Windows
runs `npm run desktop:build` on this PC and checks the installer and zip exist;
Android runs `npm run android:sync`, `npm run android:release`, and
`scripts/android/collect-apk.mjs` to copy the signed
`android/app/build/outputs/apk/release/app-release.apk` to
`build/desktop/release/Bobrby-Vacancies-<version>-android.apk` and checks it
exists. It then pushes the tag `v<version>` and creates a GitHub Release
`Bobrby Vacancies <version>` with the release notes and only the chosen
platforms' files from `build/desktop/release` (Windows: installer and portable
zip; Android: APK). Only after the release is created does it push `develop` and
`main` to `origin`. Any failure before publishing prints the step it stopped at
and leaves the remote untouched (any local version commit, `main` move and tag
stay local); a failed push after publishing prints the manual
`git push origin develop main v<version>` command. macOS and Linux builds and
GitHub Actions are out of scope; the build runs only on the owner's Windows PC.

Release notes are written in Russian and cover only the platforms included in
the release: a Windows-only release describes no APK or Android install, an
Android-only release describes no installer or portable archive. The notes end
with the practical section for each included platform: **Установка** (installer
and portable archive, SmartScreen warning) or the Android install steps, and
**Как обновлять программу** matching `docs/desktop/install-ru.md`
(§Обновление программы): in builds with the in-app updater both Windows copies
update through «Обновить программу» in the program itself (the installed copy
takes the setup exe, the portable copy the zip, from its latest Windows
release); updating by hand by closing the program and installing the new setup
over the old version or extracting the new zip over the same folder keeping
`data` stays the fallback and the only way from the first 1.0.0 release. The
same instructions go into `docs/desktop/install-ru.md` when the update process
changes. Releases including Android also cover Android install and update as
`docs/android/install-ru.md` describes (one-time unknown-sources permission, the
«Открыть с помощью» chooser's «Установщик пакетов» and Play Protect's
«Подробнее» → «Всё равно установить» for an unsigned sideload).

## Updating

The packaged app checks GitHub's release list in the background on startup
and offers a newer version for its platform in a modal dialog. «Обновить
программу» in the sidebar footer appears under «Настройки» only while a newer
version is on offer (state `available`), with the version in a badge; it opens
the dialog. «Проверить обновление» in the settings view, under the version
line, opens the same dialog and checks GitHub again only when no fresh answer is
known. In a plain browser and in development `window.bobrbyUpdater` does not
exist, so neither button is rendered.

- **Release lookup.** `createUpdater` in `electron/updater.ts` fetches
  `RELEASES_URL` (`lib/update-release.ts`: one page of up to 100 releases) with
  a 15 s timeout. `pickUpdate` skips drafts, prereleases, malformed entries and
  tags that are not `v<major>.<minor>.<patch>`. A release counts for a platform
  when it carries at least one of that platform's files: Windows needs
  `Bobrby-Vacancies-Setup-<version>.exe` or
  `Bobrby-Vacancies-<version>-win-x64.zip`; the Android flavor is described in
  `android.md`. Among releases for the running platform newer than the installed
  version the highest version is chosen by number (list order does not matter),
  so a newer Windows-only release does not hide an older Android release from a
  phone and vice versa; with none it reports `upToDate`. The chosen release's
  exact file is then required: installed copies need
  `Bobrby-Vacancies-Setup-<version>.exe`, portable copies
  `Bobrby-Vacancies-<version>-win-x64.zip`, and its GitHub `digest` must be
  `sha256:<64 hex>`. A release for the platform that lacks that exact file or
  digest is reported as an error (`no-asset`), never as "up to date"; the
  plain-text release body becomes the notes. A check failure during the startup
  check is silent (the previous state stays); a manual check shows the
  explanation.
- **State and bridge.** The main process owns `UpdateState` (`lib/update-types.ts`):
  `idle | checking | upToDate | available | downloading | preparing | installing | error`,
  plus versions, notes, bytes and a coded error. `electron/preload.ts` exposes
  `getState`, `check`, `downloadAndInstall`, `cancel`, `dismiss` and
  `onState` as six IPC calls over `ipcMain.handle("updater:*")` and one
  `updater:state` broadcast to the app window; requests from any other sender
  are refused. `UpdateProvider` and the two buttons
  (`app/_components/update-control.tsx`) render the wording chosen by
  `updateView` in `lib/update-view.ts`. On startup the dialog opens by itself
  once per newer version; «Позже» calls `dismiss`, which the updater remembers
  for that version in this run while the footer button stays visible.
- **Download and verify.** `downloadUpdateAsset` (`electron/update-download.ts`)
  streams the asset into `<temp>/bobrby-vacancies-update/<attempt>/`, hashes the
  bytes as they arrive, reports throttled progress and deletes the partial file
  on cancel or any failure; it returns only when the SHA-256 equals the digest.
  An inactivity timeout (60 s without a byte) aborts a stalled body with a
  download error. `Cancel` aborts the request (or the unpacking below) and
  returns the dialog to the offer.
- **Crawl protection.** Before a download and again before starting the helper
  the updater asks the backend's `crawlRunning()` (`electron/app-backend.ts`,
  the current sync row judged by `holdsLock`); while a crawl holds the lock it
  reports `crawl-running` and neither starts a download nor closes the app.
- **Portable staging.** The zip is unpacked with PowerShell `Expand-Archive`
  (`electron/update-stage.ts`) into a sibling folder
  `bobrby-vacancies-update-<id>` next to the portable app folder;
  `validatePortableTree` requires `Bobrby Vacancies.exe`, `portable.marker` and
  `resources/app/package.json` with the new version. The state moves to
  `preparing` for this step: the dialog shows «Подготовка обновления» with
  «Отменить подготовку», and `cancel()` aborts the signal that kills the
  PowerShell child. Unpacking has a 120 s timeout and fails with `extract`.
  The zip is deleted once the tree is validated.
- **Helper.** `writeHelperScript` writes `apply.ps1` (`electron/update-helper.ts`)
  into the attempt folder; `startUpdateHelper` starts `launch.ps1` as a normal
  (not detached) PowerShell process in the attempt folder. The launcher runs
  `apply.ps1` via `Start-Process -WindowStyle Hidden` so the helper gets its
  own process and survives the app's quit, and passes the attempt folder as
  its working directory, then waits up to 10 s for the first line in `apply.log` as proof
  the helper started. The working directory matters: Explorer starts the app
  with its folder as the working directory, and Windows refuses to rename a
  folder that is any process's working directory, so neither the launcher nor
  the helper may inherit the app folder; the helper starts the new (or
  restored old) exe with its app folder as `-WorkingDirectory` instead.
  Spawning PowerShell itself with `detached: true` is not used: on Windows
  that sets `DETACHED_PROCESS` and Windows PowerShell 5.1 exits with code 0
  without running the script. Only
  after the launcher confirms the start does the updater call `quitForUpdate`
  (sets `quitting`, closes the database handle, calls `app.quit()` without the
  crawl question); if the launcher reports a failure, the updater stays in a
  `launch` error and the program remains open. The helper waits up to 60 s for
  the old PID, then:
  - installed: runs the downloaded setup with `/S` (per-user, no elevation),
    removes the installer, checks the exe exists and starts it again;
  - portable: renames the app folder to a sibling `.old-<stamp>` backup, moves
    the staged folder into place, moves `backup\data` to the new folder's
    `data` (the database is never copied through or rewritten), starts the new
    exe (same leaf name as the old exe) and watches it for 10 s (`WatchSeconds`
    in tests). If it exited early, `Undo-Portable`:
    - when `data\backups` shows the new copy migrated the database, copies the
      newest pre-migration backup to the old folder as `data\app.db`, moves the
      new folder (with its migrated data and backups) aside to `.failed-<stamp>`
      so the newer exe stays available, restores the old folder and starts it
      (the old build could not open a newer schema);
    - otherwise moves the data back into the backup, removes the failed folder,
      restores the backup and starts the old exe.

    On success the backup is deleted. Everything is logged to `apply.log` in
    the attempt folder. Two minutes after starting the helper, if the app is
    still running (the helper gave up waiting, or quitting failed), the
    updater turns the `installing` state into a `launch` error so the dialog
    gets its close button back.
- **Cleanup.** `cleanupUpdateFiles` runs at startup with the data folder: it
  first copies the newest `apply.log` from the temp attempts to
  `<data>/update-apply.log` (so a rollback's log survives the relaunch), then
  removes entries in `<temp>/bobrby-vacancies-update/` and, for the portable
  build, stale sibling folders starting with `bobrby-vacancies-update-` or
  `<app folder name>.old-`. Failures are ignored (a helper may still hold a
  file) and the next launch retries.

The build stays unsigned, so Windows SmartScreen can still show its warning
when the program itself is first run; the updater downloads with Node's fetch,
so files it fetches carry no Mark-of-the-Web. The first update from 1.0.0 has
no updater and stays manual (see `docs/desktop/install-ru.md`).
