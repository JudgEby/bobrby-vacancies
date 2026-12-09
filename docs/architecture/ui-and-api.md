# UI and API

Covers: `app/` (layouts, pages, route handlers) and the routes the browser calls.
Read when: adding a screen, changing a tab, changing what a card shows, or
wiring a new request between the page and the database.

Status: `Planned (not implemented)`. Only `app/layout.tsx`, `app/page.tsx` and
`app/globals.css` exist today — a placeholder page.

## Screens

### List — `/`

Header: total count, the time of the last successful sync, a "Обновить" button,
and a progress line plus bar while a run is active (`Собираем: 7 из 19
страниц`).

Tabs, each with a counter:

| Tab | Condition |
|---|---|
| Все | `removed_at IS NULL` and `status != 'hidden'` and `unp NOT IN employer_hidden` |
| Новые | «Все» plus `first_seen_at` within the last 3 days; the card carries a "новое" badge |
| Избранное | `status = 'favorite'` |
| Ответил | `status = 'responded'`; the note is visible on the card |
| Архивные | `removed_at IS NOT NULL` and `status != 'hidden'` |
| Скрытые | `status = 'hidden'` or `unp IN employer_hidden` |

A card shows: title linking to the original listing, company with a "hide this
employer" action, salary, publication date, views, VIP and "новое" badges,
city, contact name, every recognised phone and e-mail with a copy button each,
the first few lines of the description with expand, and three actions —
"В избранное", "Ответил", "Не интересно". An action saves without reloading the
page.

A vacancy marked "ответил" stays in «Все» with a small marker; the design keeps
statuses visible instead of removing handled listings from the working list.

### Detail — `/vacancy/[id]`

Full description, all collected fields, a link to the original, contact images
next to their recognised text, the status switch, a note field that saves after
a pause in typing, and the employer-hide action. A vacancy with `removed_at`
shows a banner «снято с сайта» with the date.

### Empty and error states

- No data yet: explain that the first sync is running and show its progress.
- A failed sync: the recorded error plus a retry button.
- A vacancy with no contact images: no empty block at all.

## Routes

| Route | Method | Purpose |
|---|---|---|
| `/api/state` | POST | set a status, save a note, hide an employer |
| `/api/sync` | POST | start a sync (spawns the detached process) |
| `/api/sync/status` | GET | current run for the progress bar |

Request bodies are validated; a rejected body answers 400 and changes nothing.
There is no authentication: the app is bound to the owner's machine.

## Conventions

- UI strings in Russian; identifiers, comments and documentation in English.
- Recognised contacts are labelled as automatic («распознано автоматически»),
  and an invalid one as approximate, because a single wrong digit is possible.
- The original contact image is always shown next to the recognised text.
