# bobrby-vacancies — developer guide

A local, single-user tracker for the vacancies of `https://bobr.by/job/vacancy/`.
It collects every listing into a SQLite file on this computer, recognises the
phone numbers and e-mail addresses that the site draws as pictures, and keeps
the owner's marks: favourite, answered with a note, not interesting, hidden and
custom tags.

Nothing leaves the machine: no account, no cloud service, no database server.

The user-facing guide is the Russian `README.md`; the Russian installation
notes for the people who receive the desktop build are in
`docs/desktop/install-ru.md`. This file is the technical companion.

## Requirements

- Node.js 22 (verified on 22.15.0) and npm 10 (verified on 10.9.2).
- A Windows, macOS or Linux machine; the project is developed and used on
  Windows.

## First run

```
npm install
npm run dev
```

Open <http://localhost:3000>. On the first visit the page starts a crawl by
itself: it reads all list pages of the site under a progress bar, then
recognises the contact pictures. The first full pass with recognition takes
several minutes; the list is usable as soon as the pages are collected. Leave
the terminal open while the crawl runs — the crawl itself survives a server
restart, but the server must be running to show it.

`npm install` ships the English OCR model inside `node_modules`, so contact
recognition needs no network after this step.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | development server on <http://localhost:3000> |
| `npm run build` | production build: Next app plus the static web build (also type-checks) |
| `npm run start` | serve a finished build |
| `npm run web:dev` | static Vite UI on <http://localhost:5173> with `/api` proxied to port 3000 |
| `npm run web:build` | build the static UI into `build/web` (no Next server needed for the assets) |
| `npm run web:preview` | serve the built static UI on <http://localhost:4173> with `/api` proxied to port 3000 |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `vitest run`: parser, database, crawl, repositories, OCR, screens |
| `npm run sync` | the crawl in the terminal (see below) |
| `npm run desktop:dev` | the Electron window against `npm run dev` (HTTP client, no preload) |
| `npm run desktop:build` | build the static UI, crawl bundle, installer and portable zip into `build/desktop/release` |
| `npm run web:assets` | copy the OCR worker, LSTM core and raw `eng.traineddata` into `web/public/` (git-ignored) |
| `npm run android:sync` | build the static UI and run `cap sync android` |
| `npm run android:debug` | Gradle `assembleDebug` → `android/app/build/outputs/apk/debug/app-debug.apk` (debug key, id `by.bobrby.vacancies.dev`, package version + `-dev`) |
| `npm run android:debug:install` | build the debug APK, verify its dev package id with `aapt`, and `adb install -r` it on the connected phone |
| `npm run android:release` | Gradle `assembleRelease` → `android/app/build/outputs/apk/release/app-release.apk` (signed from env; production id `by.bobrby.vacancies`, owner's release pipeline only) |
| `npm run release -- <version> --notes <file> [--platforms windows\|android\|windows,android]` | publish a release: build and attach only the chosen platforms (both by default): desktop build and/or signed APK, GitHub release (owner's request only) |

### Android APK

The Android project lives in `android/` (Capacitor 8, production app id
`by.bobrby.vacancies`); `android.md` describes the adapters and the phone
acceptance checklist. Builds run on the owner's PC with Android Studio's
Android SDK (`android/local.properties`, `sdk.dir`, not committed) and a JDK 21
toolchain: `android/gradle.properties` sets `org.gradle.java.home` to Temurin 21
in `C:\Users\blood\.jdks\jdk-21.0.13.1+2` (JBR 25 is too new for Gradle 8.14.3,
JDK 20 fails Java 21 sources). Debug builds are a separate app
(`by.bobrby.vacancies.dev`, package version + `-dev`, label «Вакансии
Бобруйска (разработка)», orange B + DEV icon, no in-app updater) that installs beside
production. Install it with `npm run android:debug:install` (or manually
`adb install -r android\app\build\outputs\apk\debug\app-debug.apk`; `adb` sits
in `%LOCALAPPDATA%\Android\Sdk\platform-tools`). Agents install only this debug
APK and never install, rebuild or replace production `by.bobrby.vacancies`;
the owner installs production from GitHub Releases.

A release build reads `BOBRBY_ANDROID_KEYSTORE`,
`BOBRBY_ANDROID_KEYSTORE_PASSWORD`, `BOBRBY_ANDROID_KEY_ALIAS` and
`BOBRBY_ANDROID_KEY_PASSWORD` from the environment (user variables set with
`setx`; a shell opened before `setx` can copy
`[Environment]::GetEnvironmentVariable(name,'User')` into its process
environment). Any missing variable stops a release task with a message naming
it; `npm run release` checks the four variables before making any git change.
The keystore stays outside the repository; its location, alias and passwords
are kept only in those environment variables, never in a committed file or the
chat. Debug builds use the standard debug key.

The Android app updates itself from the same GitHub release as Windows: its
dialog checks `releases/latest`, downloads
`Bobrby-Vacancies-<version>-android.apk` into the app cache, verifies its
SHA-256 with the native `BobrbyUpdater` plugin and opens Android's package
installer (handling the one-time «Установка неизвестных приложений»
permission). On the realme phone Android also showed an «Открыть с помощью»
chooser (choose «Установщик пакетов») and Play Protect warned «Вредоносное
приложение заблокировано» → «Подробнее» → «Всё равно установить»; the Russian
owner guide `docs/android/install-ru.md` explains both steps. `npm run release`
runs the desktop build, `android:sync`, `android:release` and
`scripts/android/collect-apk.mjs`, then attaches the APK as the third release
asset. The phone acceptance checklists and the Phase 16 results are in
`android.md` (§Acceptance results (Phase 16)); the owner guide is
`docs/android/install-ru.md`.

## Daily use (behaviour the UI implements)

- **«Обновить»** reads the section again. The button is disabled while a crawl
  is shown; pressing it during a run answers «Сбор уже идёт — дождитесь, пока
  он закончится.» instead of starting a second one. After a failed run it reads
  «Повторить».
- **«Обновлять автоматически»** — the checkbox in the sidebar's sync panel. On
  (the default), a page load starts a crawl when the newest successful run is
  older than 12 hours. Off, only the button starts one. The choice is stored in
  the database and survives a restart.
- **The last-run line** («Последний сбор: сегодня, 12:15 — успешно · найдено
  938 · страниц 19 из 19…») reports the previous crawl; the `<details>` behind
  it shows found, inserted, updated, archived, recognised contacts and the
  duration. A failed run shows its error text there.

### Tabs

| Tab | What it shows |
|---|---|
| Без метки | live vacancies you have not marked at all; this is what the app opens on |
| Все | every live vacancy, without the hidden ones |
| Новые | live vacancies first seen in the last 3 days; the card carries a «новое» badge |
| Избранное | vacancies marked as favourite |
| Ответил | vacancies marked as answered; your note is visible on the card |
| Архивные | vacancies that disappeared from the site; their text, marks and note are kept |
| Скрытые | vacancies you marked «не интересно», plus every listing of a hidden employer |

### Marks, notes and hiding

Each card has three buttons: **«В избранное»**, **«Ответил»**, **«Не
интересно»**. One status per vacancy; pressing the active button again clears
the mark. Marks are stored in separate tables, so a re-sync never erases them.

**«+ добавить заметку»** sits where the note will appear, between the contacts
and the description — not among the buttons. A saved note shows its text with an
**«Изменить»** press, which turns the block into a field with **«Сохранить»** and
**«Отмена»**; only the save press writes, so a half-typed line never lands in the
database. The vacancy page has the same block, with a taller field. The note
belongs to the vacancy and survives every re-sync and archiving.

**«Скрыть работодателя (N)»** hides that employer's N live listings at once, by
UNP (the Belarusian company number printed on the card), without a
confirmation. On the «Скрытые» tab the same card offers **«Вернуть»** for the
vacancy and **«Вернуть работодателя»** for all its listings. A vacancy without a
UNP has no employer button.

### Undo

Above the cards sits **«Последние действия»** — the last marks as chips, the
newest first: «Ответил · Продавец», «Скрыл работодателя · ОАО „Славянка“» and so
on. Three chips are visible; **«Ещё N»** opens the list up to twelve, and
**«Свернуть»** folds it back. A press on a chip undoes that action and the chip
disappears. The strip keeps the last twenty actions in the database, so it
survives a reload and a restart; one chip per vacancy or employer, the newest
one replaces the older. Notes never appear there, because they save on their
own.

### Contacts

The site hides phones and e-mails inside images, so they cannot be selected as
text there. This app recognises them with a local OCR engine and shows the
result as a `tel:`/`mailto:` link with its own copy button, labelled
**«распознано автоматически»**. A reading that fails the format check is shown
with the site's picture so you can check the digits yourself and is labelled
**«распознано приблизительно»**. Every number on a card is kept, not only the
first.

Contact pictures are stored in the database, so the vacancy page shows the
original image next to the recognised text even after the listing leaves the
site.

### Tags

The dictionary lives in the sidebar: a tag can be created, renamed, recoloured
and deleted there, and attached to a card with its **«+ тэг»** button. Under the
tabs, the filter bar keeps only cards with the chosen tag, cards without the
chosen tags, or cards without any tag. Deleting a tag is an undoable chip.

## Desktop application

The same app is shipped as a Windows program for people who will never open a
terminal: an installer and a portable zip, both built from this repository. The
packaged window loads the static UI build through its own `app://` scheme, and
the Electron main process opens the SQLite database and answers the screens over
one IPC bridge (no local server or port); the data lives in
`%APPDATA%\BobrbyVacancies` (or in `data\` beside the exe for the portable
build). A packaged main process resolves `better-sqlite3` from the crawl's
`resources/sync/deps` tree through the shim in
`electron/packaged-better-sqlite3.ts`. `npm run desktop:dev` still opens the
Next dev server with the HTTP client.

Requirements for the packaged app: Windows 10 or 11, 64-bit; no administrator
rights, no Node.js.

The installer ships an empty database: the first launch collects the vacancies
by itself.

Builds with the in-app updater check GitHub releases on start, download the
right asset (the setup exe for an installed copy, the zip for a portable copy),
verify its checksum, install the new version and reopen the app; the database
and the owner's data stay in place. The sidebar's «Обновить программу» button
appears under «Настройки» only while a newer version is on offer and opens the
same dialog; «Проверить обновление» in the settings view opens it and asks
GitHub again when needed. Updating by hand — closing the app and running a
new setup exe over the old version, or unpacking a new zip over the same folder
without touching `data\` — stays the fallback and is the only way from release
1.0.0. Details are in `docs/desktop/install-ru.md` (§Обновление программы) and
`docs/architecture/desktop.md`.

## Where the data lives

- `data/app.db` — the whole database: vacancies, contacts, the owner's marks,
  notes, tags and the crawl history. The folder is git-ignored.
- `data/sync.stderr.log` — the last error output of a detached crawl, useful
  when a crawl dies before it writes its run row.
- `data/tessdata/` — unused; the OCR model lives in `node_modules`.
- `data/backups/` — copies made before a schema migration (versioned
  migrations back the file up first).

The packaged app keeps the same file in `%APPDATA%\BobrbyVacancies` (installed
copy) or in `data\` beside the exe (portable copy); the source layout is what
`npm run dev` and `npm run sync` use.

**Backup:** stop the dev server (`Ctrl+C`) and copy `data/app.db`. If
`data/app.db-wal` and `data/app.db-shm` also exist, copy them along with it.
**Restore:** stop the server, put the file back, start again. Deleting
`data/app.db` gives a fresh empty database — the next page load starts a new
crawl by itself.

The database path can be overridden with the `BOBRBY_DB_PATH` environment
variable, e.g. to keep a test copy beside the real one (the tests always use
their own temporary files and never touch `data/app.db`). `BOBRBY_DATA_DIR`
moves the whole data folder and is what the Electron main process sets.

## Manual crawl

`npm run sync` runs the same crawl as the «Обновить» button but in the
terminal, which is handy for a first look at the logs:

| Command | What it does |
|---|---|
| `npm run sync` | collect all pages and recognise contacts |
| `npm run sync -- --no-ocr` | collect pages only, about half a minute; recognised text already stored is kept |

Exit codes: `0` — the run finished `ok`; `1` — it finished `partial` or
`failed` (read the `error` column or the terminal summary); `2` — another crawl
held the lock, nothing was fetched.

## When the site changes

The parser depends on the site's markup. When bobr.by changes it, the crawl
finishes as `failed` and the database stays as it was — nothing is archived or
deleted. The last-run line shows the parser error (for example «no vacancy
cards found»).

What to do:

1. Read `docs/architecture/parser.md` — it names every selector and the
   failure rules.
2. Refresh the frozen pages under `tests/fixtures/` as `tests/fixtures/README.md`
   describes, so the tests see the new markup.
3. Run `npm test`. A failing parser test names the field or card it could not
   read.
4. Run `npm run sync -- --no-ocr` to see the real page through the new
   selectors.

## Troubleshooting

- **Port 3000 is busy** — start elsewhere: `npm run dev -- -p 3001`.
- **`npm install` fails building `better-sqlite3` or `sharp`** — both ship
  prebuilt binaries for Node 22; make sure Node is 22, not an older version.
- **The sync button answers «Сбор уже идёт», but nothing runs** — a dead crawl
  holds the lock for at most 30 minutes (the heartbeat), then the next press
  takes over. A stale `running` row in the last-run line is the same thing.
- **Recognition seems stuck** — the first pass reads about a thousand images on
  the CPU; the progress bar switches to «Распознаём контакты: N из M» when the
  pages are done. `npm run sync -- --no-ocr` skips it when only the listings
  are needed.
- **The page is empty after the first start** — the crawl starts on the first
  visit and the progress bar shows it; if it fails, the header shows the error
  and the button reads «Повторить».

## Documentation map

- `AGENTS.md` is the map: the build order in `docs/ROADMAP.md`, the topic files
  in `docs/architecture/`, and the Read Map that says which file to read and
  which command to verify for each kind of change.
- `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` explains why the project works this
  way; `docs/architecture/` describes what the code does now.
- `docs/desktop/install-ru.md` — Russian instructions shipped with the desktop
  build; `docs/android/install-ru.md` — Russian owner guide for the Android app;
  `docs/architecture/desktop.md` — what the desktop shell, packaging and
  updater do; `docs/architecture/android.md` — the Android adapters, updater
  and acceptance results.
