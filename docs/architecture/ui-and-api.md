# UI and API

Covers: `app/` (layouts, pages, components, route handlers) and the routes the
browser calls.
Read when: adding a screen, changing a tab, changing what a card shows, or
wiring a new request between the page and the database.

Status: the **list screen is implemented** (Phase 5). The detail page
(Phase 7), the state route and its buttons (Phase 6) and the sync route with
polling (Phase 8) are `Planned (not implemented)`.

## Screens

### List — `/`

`HomePage` in `app/page.tsx` is a server component with
`export const dynamic = "force-dynamic"`: a crawl runs in another process, so
the page reads SQLite on every request instead of serving a cached copy.
Everything it prints comes from `buildListPage` in `lib/list-page.ts`, which
takes the query string and `now` and returns the tab, the six counters, the
header state and the rows.

Header: «Вакансии Бобруйска», `pluralVacancies(total)`, and a rubber-stamp
line «сверено {formatSyncMoment(...)}» — the finish time of the newest `ok` or
`partial` run (`getLastCompletedSyncRun`), or «ещё не собирали» before the
first one.

Two notices may follow, each rendered only when it applies:

- the newest run failed — its `error` text in a `role="alert"` strip, with the
  command that retries it;
- a run holds the lock right now — «сейчас идёт сбор: N из M страниц». This is
  a snapshot taken at render time; polling it is Phase 8.

Tabs are plain links (`/?tab=…`), so the whole list works without JavaScript.
The tab named by the query string is resolved by `resolveTab`: a missing,
empty, repeated or unknown value lands on «Все». Counters use
`countVacancies`, which shares the `WHERE` of `listVacancies`, so a counter can
never disagree with the list behind it.

| Tab | `?tab=` | Condition |
|---|---|---|
| Все | `all` | `removed_at IS NULL` and `status != 'hidden'` and `unp NOT IN employer_hidden` |
| Новые | `new` | «Все» plus `first_seen_at` within the last 3 days; the card carries a "новое" badge |
| Избранное | `favorite` | `status = 'favorite'` |
| Ответил | `responded` | `status = 'responded'`; the note is visible on the card |
| Архивные | `archived` | `removed_at IS NOT NULL` and `status != 'hidden'` |
| Скрытые | `hidden` | `status = 'hidden'` or `unp IN employer_hidden` |

A card (`VacancyCard` in `app/_components/vacancy-card.tsx`) shows: VIP and
«новое» badges, the title linking to the original listing in a new tab,
company · city · publication date, salary, the contact name, every recognised
phone and e-mail as a `tel:`/`mailto:` link with its own copy button, the note
when the owner wrote one, and the description. A description longer than
`EXPAND_THRESHOLD` (220 characters) is clamped to four lines inside a `<details>`
whose summary offers «показать полностью»; CSS lifts the clamp while it is open,
and the shorter ones are shown whole and never clamped — a clipped tail with no
way to read it would be worse than a few extra lines. The contacts block carries
«распознано автоматически»; a contact that failed validation shows its raw text
with «распознано приблизительно». An empty description renders nothing at all.

The card has no action buttons yet: marks, notes and employer hiding arrive with
`POST /api/state` in Phase 6, and a button that changes nothing is worse than no
button.

The only client island is `CopyButton` (`app/_components/copy-button.tsx`).
The tab switch is a plain link and the description toggle is `<details>` +
`<summary>`, so the list reads without JavaScript; only copying needs it.

### Detail — `/vacancy/[id]` — Planned (not implemented)

Full description, all collected fields, a link to the original, contact images
next to their recognised text, the status switch, a note field that saves after
a pause in typing, and the employer-hide action. A vacancy with `removed_at`
shows a banner «снято с сайта» with the date.

**Open:** the database keeps only the image hash, not the PNG bytes, so «image
next to text» needs a decision in Phase 7 — re-fetch the image from the site on
demand, or show the recognised text alone.

### Empty and error states

- No rows on the current tab: «Здесь пока пусто», pointing at `npm run sync`.
- A failed sync: the recorded error plus a retry hint.
- A vacancy with no contacts: no contacts block at all.

## Routes

| Route | Method | Purpose | Status |
|---|---|---|---|
| `/api/state` | POST | set a status, save a note, hide an employer | Planned (Phase 6) |
| `/api/sync` | POST | start a sync (spawns the detached process) | Planned (Phase 8) |
| `/api/sync/status` | GET | current run for the progress bar | Planned (Phase 8) |

Request bodies will be validated; a rejected body answers 400 and changes
nothing. There is no authentication: the app is bound to the owner's machine.

## Conventions

- UI strings in Russian; identifiers, comments and documentation in English.
- Recognised contacts are labelled as automatic («распознано автоматически»),
  and an invalid one as approximate, because a single wrong digit is possible.
- Dates are printed in `Europe/Minsk` by `lib/format.ts`, in the site's own
  shape («9 декабря, 18:45»), with the year only when it differs from the
  current one.
- Styling is plain CSS in `app/globals.css`: paper and ink, Georgia for the
  display face, one accent green, one ochre for VIP. The card grid is
  `repeat(auto-fill, minmax(min(22rem, 100%), 1fr))`, so it falls to one column
  as soon as two cards no longer fit.
