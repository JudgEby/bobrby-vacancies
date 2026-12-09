# UI and API

Covers: `app/` (layouts, pages, components, route handlers), `lib/state.ts` (the
state commands behind `/api/state`) and the routes the browser calls.
Read when: adding a screen, changing a tab, changing what a card shows, changing
a mark, the note or employer hiding, or wiring a new request between the page and
the database.

Status: the **list screen is implemented** (Phase 5) with **marks, notes and
employer hiding** (Phase 6). The detail page (Phase 7) and the sync route with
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

The card's actions live in `VacancyActions` in
`app/_components/vacancy-actions.tsx`, the second and last client island. Three
status buttons — «В избранное», «Ответил», «Не интересно» — set one status; the
current one carries `aria-pressed="true"`, and pressing it again clears the mark
(`nextStatus` in `lib/state.ts`). On the «Скрытые» tab the third button reads
«Вернуть». Beside them an employer button appears: «Скрыть работодателя (N)»
with N = that employer's live listings, and «Вернуть работодателя» when the card
is hidden only because its employer was. A vacancy without a UNP has no employer
button at all. «Заметка» / «Изменить заметку» opens a `<textarea>` that saves
800 ms after the last keystroke and on blur; «сохраняю…» / «сохранено» /
«не сохранено» sits next to it, and a failure prints a Russian line under the
row. Every command is one `POST /api/state`; a successful answer calls
`router.refresh()`, so the counters, the tab a card belongs to and the note
follow from the server component, and the island keeps no copy of the list. A
status mark also shows as a `badge badge-mark` — «в избранном» or «ответил» —
so «Все» tells at a glance what is already handled.

The only client islands are `CopyButton` (`app/_components/copy-button.tsx`) and
the card's `VacancyActions`. The tab switch is a plain link and the description
toggle is `<details>` + `<summary>`, so the list reads and every card's text is
readable without JavaScript; only copying and the marks, the note and the
employer actions need it.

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
| `/api/state` | POST | set a status, save a note, hide or restore an employer | Implemented (Phase 6) |
| `/api/sync` | POST | start a sync (spawns the detached process) | Planned (Phase 8) |
| `/api/sync/status` | GET | current run for the progress bar | Planned (Phase 8) |

`POST /api/state` takes exactly one command and answers
`200 {"ok":true}`, `400 {"error":"…"}` for a rejected body, `404` for an id the
database does not hold and `409` for an employer hide on a vacancy without a
UNP. The four bodies are `{"action":"status","id","status"}`,
`{"action":"note","id","note"}`, `{"action":"hide-employer","id"}` and
`{"action":"unhide-employer","unp"}`. `parseStateCommand` in `lib/state.ts`
requires precisely the keys of the named action — an extra or missing field is a
400, so a caller typo never half-writes — checks the type of each value, and
trims a note (an empty one becomes `null`, more than `NOTE_MAX_LENGTH` = 2000
characters is rejected). `applyStateCommand` writes through the repository.
There is no authentication: the app is bound to the owner's machine.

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
