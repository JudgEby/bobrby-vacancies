# bobrby-vacancies

A local, single-user tracker for the vacancies of `https://bobr.by/job/vacancy/`.
It collects every listing into a SQLite file on this computer, recognises the
phone numbers and e-mail addresses that the site draws as pictures, and keeps
your marks: favourite, answered with a note, not interesting.

Nothing leaves the machine: no account, no cloud service, no database server.

## Requirements

- Node.js 22 (verified on 22.15.0) and npm 10 (verified on 10.9.2).
- A Windows, macOS or Linux machine; the project is developed and used on
  Windows.

## Desktop application

The same app is shipped as a Windows program for people who will never open a
terminal: an installer and a portable zip, both built from this repository. The
window shows the local server; the data lives in `%APPDATA%\BobrbyVacancies`
(or in `data\` beside the exe for the portable build).

Requirements for the packaged app: Windows 10 or 11, 64-bit; no administrator
rights, no Node.js.

| Command | What it does |
|---|---|
| `npm run desktop:dev` | the Electron window against `npm run dev` |
| `npm run desktop:build` | build the NSIS installer into `build/desktop/release` |
| `npm run desktop:portable` | build the portable zip with `portable.marker` |

The installer ships an empty database: the first launch collects the vacancies
by itself. There is no in-app updater; a new version is a new file. The Russian
instructions for the people who receive the program are in
`docs/desktop/install-ru.md`; what the code does is in
`docs/architecture/desktop.md`.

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

## Daily use

- **«Обновить»** reads the section again. The button is disabled while a crawl
  is shown; pressing it during a run answers «Сбор уже идёт — дождитесь, пока
  он закончится.» instead of starting a second one. After a failed run it reads
  «Повторить».
- **«Обновлять автоматически»** — the checkbox in the header. On (the default),
  a page load starts a crawl when the newest successful run is older than 12
  hours. Off, only the button starts one. The choice is stored in the database
  and survives a restart.
- **The last-run line** («Последний сбор: сегодня, 12:15 — успешно · найдено
  938 · страниц 19 из 19…») reports the previous crawl; the `<details>` behind
  it shows found, inserted, updated, archived, recognised contacts and the
  duration. A failed run shows its error text there.

## Tabs

| Tab | What it shows |
|---|---|
| Без метки | live vacancies you have not marked at all; this is what the app opens on |
| Все | every live vacancy, without the hidden ones |
| Новые | live vacancies first seen in the last 3 days; the card carries a «новое» badge |
| Избранное | vacancies marked as favourite |
| Ответил | vacancies marked as answered; your note is visible on the card |
| Архивные | vacancies that disappeared from the site; their text, marks and note are kept |
| Скрытые | vacancies you marked «не интересно», plus every listing of a hidden employer |

## Marks, notes and hiding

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

## Undo

Above the cards sits **«Последние действия»** — the last marks as chips, the
newest first: «Ответил · Продавец», «Скрыл работодателя · ОАО „Славянка“» and so
on. Three chips are visible; **«Ещё N»** opens the list up to twelve, and
**«Свернуть»** folds it back. A press on a chip undoes that action and the chip
disappears. The strip keeps the last twenty actions in the database, so it
survives a reload and a restart; one chip per vacancy or employer, the newest
one replaces the older. Notes never appear there, because they save on their
own.

## Contacts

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

## Where the data lives

- `data/app.db` — the whole database: vacancies, contacts, your marks, notes and
  the crawl history. The folder is git-ignored.
- `data/sync.stderr.log` — the last error output of a detached crawl, useful
  when a crawl dies before it writes its run row.
- `data/tessdata/` — unused; the OCR model lives in `node_modules`.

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
their own temporary files and never touch `data/app.db`).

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

The design document `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` explains why the
project works this way; `docs/architecture/` describes what the code does now.

## For developers

| Command | What it does |
|---|---|
| `npm run dev` | development server on <http://localhost:3000> |
| `npm run build` | production build (also type-checks the app) |
| `npm run start` | serve a finished build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `vitest run`: parser, database, crawl, repositories, OCR, screens |

`AGENTS.md` is the map: the build order in `docs/ROADMAP.md`, the topic files in
`docs/architecture/`, and the Read Map that says which file to read and which
command to verify for each kind of change.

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
