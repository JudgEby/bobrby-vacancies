# UI and API

Covers: `app/` (layouts, pages, components, route handlers), `app/_data/`
(the typed client data layer, its HTTP and desktop IPC implementations),
`app/_ui/` (the shared runtime context, `AppLink` and the crawl watcher
`sync-watch.tsx`), `app/next-runtime.tsx`,
`web/` (the static Vite app: shell, hash routes, loaders, `client-choice.ts`,
`native.ts`), `lib/desktop-bridge.ts`, `adapters/shared/app-client.ts` (the
shared in-process client), `adapters/capacitor/client.ts` (the Android client
and its matching error statuses, `android.md`) and `vite.config.mts`,
`core/use-cases/` (the read models and commands behind the screens:
`buildSidebar`, `buildSyncStatus`, `buildListPage`, `listWindow`,
`buildDetailPage`, `applyStateCommand`, `applyTagCommand`, `undoAction`),
`lib/repositories.ts` (the desktop repository bridge), `lib/update-view.ts`,
`lib/update-types.ts` and `lib/update-bridge.ts` (the sidebar update button and
its dialog), `lib/state.ts` (re-exports the state command parser and messages),
`lib/search.ts` (the search word and the list addresses), `lib/share-text.ts`
(the plain-text vacancy sent through Android's share sheet),
`lib/android-actions.ts` (the optional `AppRuntime.actions` surface:
`dial` and `share`; `app/_components/android-actions.tsx` draws the call and
share buttons that need it), `lib/theme.ts` (the palette ids, swatches and the
keeping of the `data-theme` attribute the stylesheet answers to), `lib/tag-filter.ts`
(which tags narrow the list and how), `lib/tag-client.ts` (the browser's way to
the dictionary), `lib/tag-menu-placement.ts` (which way the tag menu opens and
how tall it may be), `lib/first-run.ts` (whether an empty app opens the
first-run update-or-sync question), `lib/sync-progress.ts` (the crawl progress
texts shared by the panel and the phone header strip), the device-sync screen (`app/_components/device-sync-screen.tsx`,
`app/_ui/device-sync.ts`, `web/src/routes/sync-route.tsx`, `app/sync/page.tsx`,
`device-sync.md`) and the routes the browser calls.
Read when: adding a screen, changing the frame or the sidebar, changing a tab or
the search, changing a tag or the tag filter, changing what a card shows, changing
a mark, the note or employer hiding, or wiring a new request between the page and
the database.

Status: the **list screen is implemented** (Phase 5) with **marks, notes and
employer hiding** (Phase 6), the **detail page** (Phase 7), the **sync route,
progress bar and automatic refresh** (Phase 8), the **shared frame with the
sidebar and its settings view**, the **search**, **tags**, and the
**application layer on the shared core** (Phase 12) and the **static Vite
interface with the phone layout** (Phase 13).

## Screens

### Tab icon

`app/icon.svg` is the browser-tab icon: a white **B** on a violet `#6D28D9`
square, drawn as a path (no font file, no embedded bitmap) from measurements of
the site's own 192 px icon — the letter of `bobr.by` in a colour that tells the
two tabs apart. Next.js reads the `icon` file convention from `app/` and emits
`<link rel="icon" type="image/svg+xml">` itself, so `app/layout.tsx` carries no
icon metadata; a colour change is one hex value in that file. The desktop build
(`scripts/desktop/build.mjs`) and the Android icon and splash generator
(`scripts/android/icons.mjs`, `android.md` §Launcher icon and splash) render
their assets from the same SVG, so the browser, desktop and phone marks stay one
source.

### Frame and sidebar

`RootLayout` in `app/layout.tsx` draws the frame every screen shares: `.frame`
is a two-column grid, and `Sidebar` (`app/_components/sidebar.tsx`) is the left
column — the name «Вакансии Бобруйска», «локальный трекер · N вакансий в базе»,
the sync panel and the footer of rows: «О программе», «Поблагодарить и
связаться», «Настройки» and, in the desktop app while a newer version is on
offer, «Обновить программу» under «Настройки». The name is a link home rather than the page's
`h1`, so the vacancy page keeps its own `h1`: on the list (`usePathname` says
`/`) it is plain text — a link to the page already showing reads as a button
that does nothing — while on every other screen it is the link home, and only
that link underlines on hover. The list screen keeps a visually hidden `h1` of
the same name (`.sr-only`) so its outline still opens with a heading.

`buildSidebar` in `core/use-cases/sidebar.ts` reads through the repositories
what the column shows once per request:
`total` is `repos.vacancies.count("all")` (archived and hidden excluded, the
number the old header printed), `sync` is `buildSyncStatus`,
`textScalePercent` is the saved slider value, `theme` is the saved palette id
(`light` by default), `tags` is the dictionary with the
number of vacancies each tag carries. The frame has no width cap: the column sits at the
window's left edge and the page takes every pixel left of it, so a wide monitor
fills with cards instead of empty paper. The column is `position: sticky` and
has the window's height as its ceiling; below `60rem` of width it stacks above
the page, back in the shape of the old header with the heavy rule under it.

The dictionary's rows live in a band that is what bends when the column runs out
of room, so a long list never pushes «Настройки» off the bottom. The band is
capped at ten rows and floored at four (`--tag-band-max` and `--tag-band-min` on
`.tag-settings`, both in `rem` so they follow the saved text size); past ten the
rows scroll inside the band, under a soft fade that says the list goes on, while
a short window squeezes the band towards its floor. The block as a whole stops
shrinking at `--tag-settings-floor` — the heading, the floor and the «+ Новый
тэг» button — so the button under it is never painted over, and the column's own
scroll appears only when even that does not fit.

The main view holds the crawl panel and, under it, the tag dictionary
(`TagSettings`) — the list with «Изменить», «Удалить» and «+ Новый тэг» — and
then the footer pinned to the bottom. «О программе» links to `/about`;
«Поблагодарить и связаться» opens `SUPPORT_URL` (`lib/links.ts`) in a new tab
(`target="_blank"`, `rel="noreferrer"`; the desktop shell hands external links
to the system browser); «Настройки» opens the settings view. The dictionary is
drawn from the props the server read, never fetched by the browser: a tag
created in a card's menu refreshes the page, and the fresh list arrives with
that refresh.

`UpdateProvider` (`app/_components/update-control.tsx`) wraps the sidebar and
reads `window.bobrbyUpdater` once (`useSyncExternalStore` with a `false` server
snapshot, so a plain browser and `npm run dev` render no update controls and
the server HTML matches the first client render). It owns the update state and
one `UpdateDialog` at the aside's root, so the dialog also opens while the
settings view is showing. `UpdateFooterButton` is the accented pill «Обновить
программу» under «Настройки»: it appears only while the state is `available`
(a newer version is on offer), shows that version in a badge
(`updateFooterButton` in `lib/update-view.ts`), and stays after «Позже» so the
offer can be reopened. `UpdateCheckButton` is «Проверить обновление» in the
settings view, under the version line, whenever a platform exposes
`window.bobrbyUpdater` (the packaged Windows app and the release Android app;
the `-dev` debug build publishes none, so its update controls stay hidden); it opens
the same dialog and asks GitHub again only when no fresh answer is known
(`updateNeedsCheck`). The dialog is a native `<dialog class="undo-dialog
update-dialog">` with wording from `updateView`: the offer with the current and
new versions, plain-text release notes, and «Обновить сейчас» / «Позже»;
download progress with «Отменить загрузку»; «Подготовка обновления» (unpacking
the portable archive) with «Отменить подготовку»; «Установка обновления» with
no buttons while the app closes; or a plain explanation for each error code
with «Проверить снова» / «Повторить» / «Закрыть» (Android adds `permission`
and `install`: the one-time unknown-sources screen and a failed installer
launch). The updaters in Electron and Android open the dialog by themselves
when their startup check finds a newer release and remember «Позже» for that
version. While installing the dialog cannot be dismissed and Escape is
ignored. The dialog never renders release notes as HTML; the Android updater
details are in `android.md` (§In-app updater).

«Настройки» swaps the column's main view for the settings view — «← Назад», a
heading, `ThemeControl`, `TextSizeControl`, the version line and, in the desktop app,
`UpdateCheckButton` — without touching the address. Both views stay mounted and
the inactive one carries `hidden`, so the sync panel keeps polling and refreshes
the list while the settings are open. Focus moves to «Назад» on opening and
back to «Настройки» on return. Because the frame is shared, an automatic crawl
may start on any screen, not only the list.

#### First run

`needsFirstRunChoice` in `lib/first-run.ts` decides whether the sidebar opens
`FirstRunDialog` (`app/_components/first-run-dialog.tsx`): only when the runtime
has `deviceSyncRole` (the packaged desktop and Android apps, not a plain
browser), the live count `total` is 0, and `sync.last` and `sync.current` are
both null. The dialog is a native modal `<dialog>` («Обновить вакансии или
синхронизировать?» with «Обновить сейчас» and «Синхронизировать»); Escape is
cancelled and a backdrop press does nothing, so it closes only by a choice.
While unanswered, `SyncPanel` receives `autoStartBlocked`, which holds the
first crawl; «Обновить сейчас» switches it to `startNow` and `SyncPanel` starts
one crawl at once, even with the automatic switch off. «Синхронизировать» opens
`/sync` through `navigate` and keeps the automatic start blocked for the rest
of the session (`autoStartBlocked`).

### List — `/`

`HomePage` in `app/page.tsx` is a server component with
`export const dynamic = "force-dynamic"`: a crawl runs in another process, so
the page reads SQLite on every request instead of serving a cached copy.
Everything it prints comes from `buildListPage` in
`core/use-cases/list-page.ts`, which reads through the repositories, takes the
query string (`?tab=`, `?shown=`, `?q=`, `?tags=`, `?tagsMode=`) and `now` and returns
the tab, the six counters, the search word with its match count, the tag bar, the
sync state and the rows of the depth it renders. One render
carries one page of cards — 60 by default, more when the address asks for a
deeper slice, never more than the tab holds — because rendering every row of
«Все» meant 5.25 MB of HTML for 910 cards and a browser that could not answer a
scroll.

The page starts with the tab bar: the name, the count and the crawl block moved
to the frame's sidebar. The `SyncPanel` island
(`app/_components/sync-panel.tsx`) has four parts:

- «Обновить» (it reads «Повторить» after a failed run, «Обновляю…» while a press
  is in flight), disabled while a crawl is shown;
- «Обновлять автоматически» — a checkbox that posts to `/api/settings`;
- the progress bar and «Собираем: 7 из 19 страниц», switching to «Распознаём
  контакты: 12 из 40» once every page is read, and a sliding bar with no number
  before page 1 told how many pages there are. The bar keeps its motion even
  where `prefers-reduced-motion` is set — like the card's goodbye, it is a
  signal: a bar that jumps or freezes reads as a hung crawl;
- the last-run line from `describeLastRun`, a `<details>` with
  `describeRunDetails` behind it, and the error text of a failed run.

The progress texts come from `crawlProgress` and `crawlStripLine` in
`lib/sync-progress.ts`, shared with the phone header strip.

`TextSizeControl` (`app/_components/text-size-control.tsx`) in the settings view
is the «Размер текста» slider: a small «а», the track, a large «А» and the saved
percent. It is the only place the size is changed, on every screen. Every font
size in `globals.css` is in `rem`, so the slider moves one root multiplier —
`html { font-size: calc(100% * var(--text-scale, 1)) }` —
and the whole page follows, the way browser zoom would, but saved. `RootLayout`
reads the saved percent itself, so the first byte of HTML is already the right
size. Dragging changes only the number under the thumb: growing the page
mid-drag would shift the slider itself, since every line around it grows too, so
the release is what applies the size and posts `{"textScale": percent}`;
`lib/text-scale.ts` holds that rule (`dragTextSize`, `settleTextSize`,
`acceptTextSize`, `failTextSize`), and a refused save puts the page and the
thumb back on the stored size with a Russian message — unless a newer release is
already queued, in which case the owner's latest word stays on screen and the
next attempt speaks for it. A release that lands while a save is in flight waits
its turn instead of racing, and the stored size is named after the percent the
request carried, never after whatever the thumb did meanwhile. A control mounted
after a client-side navigation takes the size the page is actually drawn at
(`percentOfScale`) rather than the possibly older server value.

`ThemeControl` (`app/_components/theme-control.tsx`), above the slider, is the
«Оформление» radio group: «Светлая», the dark palettes «Тёмная бумага»,
«Графит» and «Полночь», and the mid palettes «Сумерки», «Какао» and «Морская
дымка», each with a swatch of its paper and accent. A press sets the root
`data-theme` attribute — `globals.css` holds the light tokens in `:root` and one
`[data-theme="…"]` block per dark or mid palette, with all eight tag tones
redeclared under it — then posts `{"theme": id}`. `createThemeSession` in
`lib/theme.ts` owns the save queue: one request at a time, the newest pick waits
behind it, a confirmed save paints the shown theme again (a sidebar reload that
crossed the request must not leave the old palette up), and a refused save
returns the page to the saved palette with a Russian message unless a newer pick
is queued. Arrow keys, Home and End move the choice and only the chosen option
is a tab stop (`themeIndexForKey`). `RootLayout` writes `data-theme` on `<html>`,
so the first byte is already the right palette; the mount value comes from the
sidebar and is not overwritten by the `localStorage` head start. The dark
palettes invert the accent: a light accent with the dark `--on-accent` ink on
it, replacing the old hard-coded `#fff` text, and shadows and the scrim come
from theme tokens too. `tests/theme.test.ts` reads the stylesheet and checks
every text and coloured-control pair of the six new palettes against WCAG AA
(4.5:1), plus the swatch hexes in `lib/theme.ts`.

`Sidebar` owns one `useSyncWatch` (`app/_ui/sync-watch.tsx`) for the whole
frame. It polls `/api/sync/status` once a second while a run exists, calls
`refresh()` (after `rememberScroll()`) when the run ends, starts at most one
crawl per page load on its own when the server said `autoSyncDue` — or at once
for «Обновить сейчас» — and holds the starting state, the 409 «Сбор уже идёт»
message and the failed-start message. It publishes the watch through
`SyncWatchProvider`; `SyncPanel` receives the same watch as a prop, so after
the owner closes the drawer the panel and the phone header strip keep drawing
the same run under one timer. Rendered alone, `SyncPanel` starts its own watch
with the same rules.

Tabs are plain links (`/?tab=…`, and plain `/` for the default «Без метки»), so
the whole list works without JavaScript.
The tab named by the query string is resolved by `resolveTab`: a missing,
empty, repeated or unknown value lands on «Без метки» (`DEFAULT_TAB`). Counters
use `countVacancies`, which shares the `WHERE` of `listVacancies`, so a counter
can never disagree with the list behind it. The sidebar's «N вакансий в базе» is
the «Все» count, never the default tab's, so marking vacancies does not shrink
it.

| Tab | `?tab=` | Condition |
|---|---|---|
| Без метки | `unmarked` (default, `/`) | `removed_at IS NULL` and `status = 'none'` and `unp NOT IN employer_hidden` |
| Все | `all` | `removed_at IS NULL` and `status != 'hidden'` and `unp NOT IN employer_hidden` |
| Новые | `new` | «Все» plus `first_seen_at` within the last 3 days; the card carries a "новое" badge |
| Избранное | `favorite` | `status = 'favorite'` |
| Ответил | `responded` | `status = 'responded'`; the note is visible on the card |
| Архивные | `archived` | `removed_at IS NOT NULL` and `status != 'hidden'` |
| Скрытые | `hidden` | `status = 'hidden'` or `unp IN employer_hidden` |

#### Tags

The tag filter bar (`TagFilterBar` in `app/_components/tag-filter-bar.tsx`) sits
between the tabs and the undo strip, whenever the open tab has tagged vacancies
or the untagged filter is on by hand. Its first chip, «без тэгов», is a dashed
grey toggle showing the number of the tab's vacancies carrying no tag at all
(shown even at zero); pressing it clears the selected tags and narrows the list
to those vacancies, and pressing it again or a tag chip leaves it. Each other
chip is a link that toggles one tag and keeps the tab and the search word, so
filtering needs no JavaScript; a chip carries the tag's colour, its name and the
number of that tab's vacancies carrying it. Those numbers count the tab only —
never the search word and never the other selected tags — so the bar does not
flicker as the owner presses. The switch «все выбранные / любой из них / без
выбранных» says whether a card must carry every selected tag, any of them, or
none of them. It does nothing until a tag is selected (and never in untagged
mode), so it is drawn inert before that; with one tag it is live, because «без
выбранных» already reads differently from the other two. «Сбросить» is a link
back to the bare tab and disabled while nothing is selected. A tag the dictionary
holds but this tab does not use is absent from its bar; if such a tag is selected
by hand, it joins the bar with a zero, so the empty screen has something to
explain it. Switching tabs drops the selection: the bar belongs to the tab it
filters.

The selection lives in the address as `?tags=3.7` (ascending, dot-separated) and
`?tagsMode=any` or `?tagsMode=none`; a missing mode means «все выбранные». The
untagged chip is `?tagsMode=untagged` with no `tags` parameter and ignores any
`tags` typed beside it. The `none` mode keeps the cards that carry no selected
tag at all, and the result line and the empty screen say «без выбранных тэгов»
instead of «с тэгами»: an empty list under it reads «Все вакансии этой вкладки
несут хотя бы один из тэгов: …», which is the condition that emptied it, whether
one tag or several are selected. In untagged mode the result line says «Найдено N
без тэгов» (with a search word «Найдено N по запросу «…» без тэгов»); an empty
result reads «Все вакансии этой вкладки уже с тэгами» or «По запросу «…» без
тэгов ничего не нашлось». An id the dictionary
does not hold is dropped, like an unknown tab falls back, so an old link to a
deleted tag widens the list instead of emptying it. Anything that carries the tab
carries the filter: `?shown=`, `/api/list`, the search field's own form, a card's
link to `/vacancy/<id>?from=…&q=…&tags=…` and the detail page's «← ко всем
вакансиям».

#### Search

`SearchBox` (`app/_components/search-box.tsx`) sits above the tab bar. Typing
pauses 300 ms (`SEARCH_DELAY_MS`), then the island pushes the address with
`?q=`; Enter searches at once, and the form itself is a plain GET, so the
field works with JavaScript off. The word is read by
`parseSearchQuery` in `core/domain/search.ts` (re-exported by `lib/search.ts`): trimmed, inner spaces collapsed, capped at `SEARCH_MAX_LENGTH`
(100 characters); a blank value is no search at all.

The search is always **inside the open tab**, never the whole base: the tab's
`WHERE` still applies, so «Скрытые» and «Все» search different lists. The
counters keep their tab sizes, and `matchCount` is the separate number printed
as «Найдено N по запросу „…“ · Сбросить»; switching a tab carries `q` along
(`tabHref(tab, query)`), and the result line's «Сбросить» returns the bare tab.
An empty result on any tab but «Все» offers «Поискать во вкладке „Все“».

The cross inside the field is the page's own, not the browser's: the native
`::-webkit-search-cancel-button` is switched off in `globals.css`, and
`search-reset` is an `a` to the bare list of the open tab, so it clears the
search with JavaScript off as well. With JavaScript its click also cancels the
pending 300 ms pause, empties the field and puts the cursor back. CSS hides the
cross while the field is empty (`:placeholder-shown`), so it stands whenever
there is text — focused or not.

Fields searched are the title, the company, the contact name and the plain
description text — notes, phones and e-mails are not. Comparison folds case,
`ё` as `е` and whitespace (`normaliseSearchText`), and the word matches inside
a longer one, so «грузчик» finds «грузчики» and «погрузчик». SQLite's `lower()`
folds ASCII only, so the filtering happens in code: `listVacancies` and
`countVacancies` take `search` (a `ListWindow.search`), and with one they take
the tab's rows without a SQL window, keep the matches and slice afterwards —
`offset` then counts matching rows, never rows outside the search. Without a
search the SQL window is unchanged.

The word travels with everything that carries the tab: `/api/list?q=` pages a
search, the rewritten `?shown=` address keeps it, the no-JavaScript «Показать
ещё» link keeps it, a card links to `/vacancy/<id>?from=<tab>&q=<word>`, and
the detail page's «← ко всем вакансиям» returns to the same search.

The cards and their endless scroll are `VacancyFeed` in
`app/_components/vacancy-feed.tsx`, a client island that owns the rendered
rows. It is seeded with the server's first page, watches a sentinel past the
last card, and once that sentinel comes within 1200 px of the viewport fetches
the next page from `GET /api/list`, drops ids it already shows and appends the
rest. The address does not count how far the owner has read: it carries the
depth the viewport needs — the whole page covering the lowest visible card,
measured on a scroll listener throttled to one frame — and is rewritten with
`window.history.replaceState` only when that page changes. A reload at the top
therefore renders one page, a reload in the middle renders the page covering
that place, and Next.js keeps the call in its router, so the `router.refresh()`
after a mark, a note or a finished crawl renders again at that viewport depth.
That depth is right, but the document can still land at the top: Next.js 16
scrolls the page up when a refresh has to retry after a native
`window.history.replaceState` changed the search params
(vercel/next.js#98323). `lib/scroll-anchor.ts` holds the owner's place instead.
Every island that is about to refresh (`VacancyFeed`'s bulk mark,
`VacancyActions`' mark, `VacancyNote`'s save, `UndoPanel`, `SyncPanel`) calls
`rememberScroll()` first, which records the up to five cards at the top of the
viewport — skipping cards that are already playing their goodbye — together
with the pixel offset and the address. Once the rows on screen are the server's
own — an appended endless-scroll page does not count — `VacancyFeed` calls
`restoreScroll()` from a layout effect, which one animation frame later moves
the page by the distance the first surviving card travelled; when no remembered
card survived, the old pixel offset is restored and the browser clamps it. The
memory is dropped when another tab or search word is on screen — the depth
`?shown=` is ignored, because the feed moves it while the owner scrolls — or
when it is older than two seconds, so a later unrelated refresh never moves the
page. While a restore is pending the feed writes no depth at all: between Next's
scroll and the restore the viewport sits at the top of a list it is not reading,
and the address must not say so. This is a workaround, not a feature: the file
and its call sites go away once Next stops scrolling a retry.
Paging stops at the tab's total,
on a response that brings no new id (a card was hidden between two requests —
the guard that keeps the scroll from asking forever), and on a failure, which
prints «Не удалось догрузить. Повторить» and pauses the automatic loading until
that button is pressed. Depth rules live in `core/domain/list-paging.ts` (re-exported by
`lib/list-paging.ts`): one page is 60 cards, and `?shown` is clamped to at least 60 and at most the tab's count
(the number of matches while a search is on), with junk falling back to 60.

Without JavaScript the island never runs and a `<noscript>` link under the
cards opens `/?tab=<tab>&shown=<rows + 60>#card-<last id>`; the server renders
that deeper page whole and the browser jumps to the last card the owner had
already read. Cards therefore carry `id="card-<id>"`.

A card (`VacancyCard` in `app/_components/vacancy-card.tsx`) shows: VIP and
«новое» badges, the title linking to the vacancy's own page at `/vacancy/<id>`
with a small «на сайте ↗» link to the original listing in a new tab,
company · city · publication date, salary, the contact name, every recognised
phone and e-mail as a `tel:`/`mailto:` link with its own copy button (on
Android a phone also gets a «позвонить» button and the title row a share icon
— `android.md` §Call and share buttons; both render only when the runtime
carries `actions`), the
employer's UNP row (`UnpContact` in `app/_components/unp-contact.tsx`) as
plain monospace text with its own copy button (`what="УНП"`), the note
block, and the description. The contacts block renders when there is at least
one recognised contact or a non-empty `unp`; the UNP row is always last.
A description longer than
`EXPAND_THRESHOLD` (220 characters) is clamped to four lines inside a `<details>`
whose summary offers «показать полностью»; CSS lifts the clamp while it is open,
and the shorter ones are shown whole and never clamped — a clipped tail with no
way to read it would be worse than a few extra lines. The contacts block carries
«распознано автоматически» only when there is at least one phone or e-mail
contact row (valid or not); a contact that failed validation shows its raw text
with «распознано приблизительно». An empty description renders nothing at all.

The tags sit in `VacancyTags` (`app/_components/vacancy-tags.tsx`), between the
description and the actions: soft-tinted chips in alphabetical order, each with a
«×» that removes it in one press, and a quiet «+» (a «+ тэг» button when the card
carries none). The «+» opens `TagMenu` — the whole dictionary as checkboxes, a
press toggling one tag at once and the menu staying open, so three tags go on in
one visit. Its last row opens `TagForm` (the name and the eight colour swatches)
and creates a tag that lands on this card. When the menu opens, `TagMenu`
measures the tag block and its own rendered rect with `placeTagMenu`
(`lib/tag-menu-placement.ts`), and measures again when its content grows or
shrinks (the create form, an error line): it hangs under the block while it fits
there, flips above the block near the bottom of the window, and when neither side
has room it opens on the roomier side capped to that room, scrolling inside. The menu
closes on Escape, on a press
outside, on «Готово» and on a second press of «+». The island draws a press at
once and tells the server after it; the page refreshes once, when the menu closes
after a change, so the bar's numbers and «Найдено» follow without the list
jumping between two tags. A close that comes before the server has answered waits
for the answer first — otherwise the bar would keep the numbers from before it.
A «×» has no menu and refreshes at once. Tags belong to the owner: a sync never
touches them.

The note lives in its own block, `VacancyNote` in
`app/_components/vacancy-note.tsx`, between the contacts and the description —
never among the status buttons, because it belongs beside its own text. With a
note it shows the text (with its line breaks kept) and a quiet «Изменить»; with
none, a quiet «+ добавить заметку». A press turns the block into a `<textarea>`:
«Сохранить» writes and closes the editor, «Отмена» and Escape drop the draft,
Ctrl+Enter saves. Only the save press writes — one `POST /api/state` with
`{"action":"note","id","note"}` — so a half-typed line never reaches the
database; while the request runs the buttons are disabled and «сохраняю…» sits
beside them, and a failure keeps the draft with a Russian line under it. An empty
draft saves as no note, and the block goes back to «+ добавить заметку».

The card's actions live in `VacancyActions` in
`app/_components/vacancy-actions.tsx`, a client island of the card. Three
status buttons — «В избранное», «Ответил», «Не интересно» — set one status; the
current one carries `aria-pressed="true"`, and pressing it again clears the mark
(`nextStatus` in `lib/state.ts`). On the «Скрытые» tab the third button reads
«Вернуть». Beside them an employer button appears: «Скрыть работодателя (N)»
with N = that employer's live listings, and «Вернуть работодателя» when the card
is hidden only because its employer was. A vacancy without a UNP has no employer
button at all. Every command is one `POST /api/state`; a successful answer calls
`router.refresh()`, so the counters, the tab a card belongs to and the note
follow from the server component, and the island keeps no copy of the list. A
status mark also shows as a `badge badge-mark` — «в избранном» or «ответил» —
so «Все» tells at a glance what is already handled.

#### Bulk selection

Several cards can be picked and marked at once. `VacancyFeed` owns the
selection (`SelectionState` from `lib/selection.ts`); `VacancyCard` renders the
checkbox in its top-right corner — 1.25 rem, deliberately larger than the
sidebar's auto-sync switch — with the label «Выбрать вакансию: <название>», and
adds `is-selected` to the article, an accent frame with a soft tint. A picked
card next to an archived one keeps both frames.

| Gesture | What it does |
|---|---|
| checkbox press | toggles one card and makes it the anchor |
| Shift + press on the checkbox or on the card's free area | picks the whole range from the anchor, replacing the earlier selection like a file manager; links, buttons and the note field keep their own behaviour |
| right-click on a card | toggles the card and makes it the anchor; the browser menu is suppressed except inside the note field |
| right button held while the pointer crosses the list | toggles each card it enters; a card ignores a second toggle for `SWEEP_GUARD_MS` (200 ms) |

The rules themselves are pure functions in `lib/selection.ts` — `toggleCard`,
`selectRange`, `sweepApplies`, `pruneSelection`, `clearSelection` — so they are
tested without a browser: the vitest environment is `node`, with no DOM. The
feed keeps the anchor, the swept card and a map of when each card last toggled,
forgets a picked card that left the list (`pruneSelection`), and ends the sweep
on `pointerup` or `pointercancel` anywhere.

While anything is picked, `BulkBar` (`app/_components/bulk-bar.tsx`) sits fixed
at the bottom centre: «Выбрано: N» and five buttons — «Не интересно», «В
избранное», «В Ответил», «Снять метку», «Снять выделение». A spacer under the
cards keeps the last row out from under it. Each button opens `ConfirmDialog`
(`app/_components/confirm-dialog.tsx`, the same native `<dialog>` the undo strip
uses), whose sentence is built by `bulkQuestion(key, count)` with
`pluralVacancies` and a matching verb form, so «1 вакансия получит» and «12
вакансий получат» both read right.

Four buttons post `{"action":"status-many","ids":[…],"status":…}`; «Снять
выделение» only drops the picks. A successful batch plays the same goodbye for
the cards the tab drops (`cardsLeaving` in `lib/bulk-mark.ts`, which asks the
single card's own `leavesTab`), waits 540 ms — the fade, its fallback and the
beat — then calls `router.refresh()` and clears the selection. A failure prints
a Russian line in the bar and keeps the picks.

A press that takes the card off the current tab gets a goodbye: the article
fades out in place over 0.31 s, rising 20 px, shrinking to 0.90 and softening
with a 7 px blur (`.card.is-leaving`, `@keyframes card-leave` — the owner picked
these numbers by eye in a throwaway sandbox page, and `tests/card-leave-animation.test.ts`
keeps the stylesheet to them). A beat of 160 ms follows the animation before
`router.refresh()` replaces the list, so the card is seen to go and the gap closes
after it, not under it. The rule is one: the card
stays while the tab still holds the state the press produces (`staysOnTab` and
`leavesTab` in `lib/tab-membership.ts`, kept free of SQLite so the island may
import it). «Не интересно» on «Все», any mark on «Без метки», «Скрыть
работодателя» on a live tab and un-marking on «Избранное»/«Ответил» therefore
animate; «В избранное» on «Все» does not, because the card stays. The buttons
remain disabled until the refresh, and a 380 ms fallback ends the wait if no
animation event ever comes. The `prefers-reduced-motion` block below drops every
other animation on the page, but this card's goodbye is exempt: the owner's own
machine reports reduced motion (Windows animation effects are off) and the owner
picked this gesture anyway, so both the stylesheet and `fadeOut` keep it. Notes
never move a card, so they never animate.

Between the tabs and the cards sits the undo strip (`UndoPanel` in
`app/_components/undo-panel.tsx`) whenever `action_log` holds a chip: folded it
shows the three newest, the newest first, with «Ещё N»; opened it shows up to
twelve with «Свернуть» (`visibleChips`). A chip reads «Ответил · Продавец»,
«Скрыл работодателя · ОАО „Славянка“» for an employer, or «Удалил тэг ·
Доставка» for a deleted tag, and its tooltip adds the
moment in Minsk time; the wording comes from `chipLabel` in
`lib/action-label.ts`, which is kept free of SQLite so the browser may import it.
A press is one `POST /api/undo`; on success `router.refresh()` brings the card
back, moves the counters and removes the chip. A failure prints a Russian line
under the strip, and a 404 says the action is already undone. A press first
opens a native `<dialog>` («Отменить действие?» with the chip's own sentence,
«Отменить действие» and «Закрыть»): an undo restores a state the owner has
already left, so a stray click must not do it. Escape, «Закрыть» and a click on
the backdrop close it without changing anything.

An archived card (`removed_at` set) follows one rule on every tab: the article
gains `card is-archived` — a 2 px red frame — and the badge row ends with
`badge badge-archived`, «снято с сайта 5 декабря · 5 дней назад»
(`formatDayMonth` and `formatDaysAgo` in `lib/format.ts`, both in Minsk calendar
days). Only «Избранное», «Ответил», «Архивные» and «Скрытые» can hold such
cards — «Все» and «Новые» filter `removed_at IS NULL` — so the frame never turns
a whole tab red; the detail screen keeps its own «снято с сайта» notice.

The client islands are `CopyButton` (`app/_components/copy-button.tsx`),
`VacancyActions`, `UndoPanel` and `SyncPanel`; everything else is a server
component. The
tab switch is a plain link and the description toggle is `<details>` +
`<summary>`, so the list reads and every card's text is readable without
JavaScript; only copying, the marks, the note, the employer actions, the
endless scroll and the sync panel need it. `VacancyCard` in
`app/_components/vacancy-card.tsx` is marked `"use client"` because the feed
renders it in the browser too.

### Detail — `/vacancy/[id]`

`VacancyPage` in `app/vacancy/[id]/page.tsx` is a server component with
`export const dynamic = "force-dynamic"`. It awaits `params`, calls
`buildDetailPage` in `core/use-cases/detail-page.ts` with the repositories, and
calls `notFound()` when the builder returns `null`, so a hand-typed or stale
address lands on `app/not-found.tsx` («Вакансия не найдена», link back to the
list) with a 404.

`buildDetailPage(repos, rawId, now)` is the database-free part, tested without
a browser: `parseVacancyId` accepts a plain run of ASCII digits only (`abc`,
` 12`, `-1`, `0`, `12.5`, `1e3` are all `null`), then `repos.vacancies.get`
supplies the row and `repos.vacancies.readContactImages` supplies the stored
PNGs in one call for the whole card.
Each contact comes back as `DetailPageContact` — the `VacancyContactRow` plus
`imageUrl`, a `data:` URL or `null` when the bytes were never stored.

`VacancyDetail` in `app/_components/vacancy-detail.tsx` renders it, inside the
shared frame under the sidebar; the vacancy title is the page's `h1`: «← ко всем
вакансиям», the badges and the mark, the title (link to the site), the company
(link to the company page) · city, the publication date · contact name, the
salary, the contacts block, the whole description and the actions.

The card on the list links to `/vacancy/<id>?from=<tab>&q=<word>` (no `?from=`
for the default «Без метки», no `q` without a search), and the page turns those
values through the list's own `resolveTab` and `parseSearchQuery` into
`backHref` via `tabHref`, so «← ко всем вакансиям» returns to the same tab and
the same search — plain `/` for the default tab; an unknown or repeated value
falls back to «Без метки».

- Contacts are the same list as on a card — every phone and e-mail as a
  `tel:`/`mailto:` link with its own copy button — plus the employer's UNP row
  (`UnpContact`) last when the vacancy has one, and the picture the site
  drew (`img.detail-image`, `alt` naming the kind) under a contact whose bytes
  are in `contact_images`. The section renders when there is at least one
  recognised contact or a non-empty `unp`; the caption and picture sentence
  appear only when at least one phone or e-mail contact row exists (valid or
  not). The caption says «распознано автоматически» and adds
  «рядом показана картинка с сайта, сверьте цифры» only when at least one
  picture is actually on the screen; an invalid contact keeps «распознано
  приблизительно». An e-mail goes into `mailto:` through `encodeURI`, so a
  doubtful OCR reading with a space still opens a usable draft.
- The description is `descriptionText` split on its line breaks into
  paragraphs, shown whole: no `<details>`, no clamp. The site's
  `description_html` is never injected as markup.
- A vacancy with `removed_at` gets a «снято с сайта» strip with the date; its
  contacts and note are still shown.
- The note is the same `VacancyNote` block as on a card, in the same place —
  after the contacts, before the description — with a taller editor (six rows).
  It is closed until a press, like everywhere else.
- The tags are the list's own `VacancyTags` block, in the same place — after the
  description, before the actions. There is no filter bar: the page has no tabs
  to narrow.
- The actions are the list's `VacancyActions` island: the three status buttons
  and the employer action, behaving as on a card.

### About — `/about`

`AboutPage` in `app/about/page.tsx` is a server component inside the shared
frame: `.about` is a sheet of paper with «← К вакансиям» (`href="/"`) at the
top, the heading «О программе», and a plain-language guide for someone who is
not a computer person. It says what the program is, that it was made to add
what the source site lacks, and walks through the jobs in order: the first
collection, the tabs, the marks and the undo strip, bulk selection (a checkbox
per card or a held right-button sweep across the list, then the bottom bar's
batch buttons), notes, tags, search, copied contacts (recognised automatically,
with the site's picture to check), hiding an employer, and the text size in
«Настройки». It says the data stays on the owner's computer (`data` beside a
portable copy), links «Поблагодарить и связаться» to `SUPPORT_URL`, and ends
with a quiet `about-version` line. When a button or a step in the app changes,
update this guide with it: the tests in `tests/about-page.test.tsx` guard the
topic list, not every word.

### Empty and error states

- No rows on the current tab: «Здесь пока пусто», pointing at `npm run sync`.
- No rows for a search word: «По запросу «…» ничего не нашлось», plus a
  «Поискать во вкладке «Все»» link on every tab but «Все».
- No rows for the selected tags: «С этими тэгами ничего не нашлось» and
  «Сбросить тэги»; with a search word on too, both resets are offered.
- No rows in untagged mode: «Все вакансии этой вкладки уже с тэгами», or «По
  запросу «…» без тэгов ничего не нашлось» with a search word, and «Сбросить
  тэги». A tab that holds no vacancies at all keeps its own empty screen
  («Здесь пока пусто») even under `?tagsMode=untagged`.
- A tab with no tagged vacancies: no bar at all — unless the untagged filter is
  on by hand, when the bar shows its active chip and «Сбросить».
- A failed sync: the recorded error plus a retry hint.
- A vacancy with no contacts: no contacts block at all.

## Device sync screen

`/sync` (sidebar footer «Синхронизация», Next page `app/sync/page.tsx`, SPA
route `SyncRoute`) renders `DeviceSyncScreen` in one of two roles taken from
the runtime: **host** on the desktop (calls `window.bobrbyApp.invoke` with the
`deviceSync.*` methods through `desktopDeviceSyncBridge`) and **guest** on
Android (calls the `DeviceSyncGuestBridge` passed through the Vite runtime).
Without either bridge, as in a plain browser, the screen says sync is
available in the apps. The desktop screen shows «Принимать телефон», the
code, the manual address, the pending-replace confirmation and the summary;
the phone screen shows discovery and pairing, the first-sync merge-or-replace
dialog, «Синхронизировать», «Заменить данные…» and «Забыть компьютер».
Both poll their bridge once a second. Details: `device-sync.md`.

## Static web UI

`web/` is the standalone browser interface: Vite 8 builds the same React
screens from `app/_components/` into static files under `build/web` with
relative asset paths (`base: "./"`) and hash routes (`#/`, `#/vacancy/<id>`,
`#/about`, `#/*` renders `NotFoundScreen`). It needs no Next server to load;
`vite.config.mts` aliases `@` to the repository root and inlines the
`package.json` version into `process.env.NEXT_PUBLIC_APP_VERSION`. The `web:dev`
(port 5173) and `web:preview` (port 4173) commands proxy `/api` to the local
server on port 3000, which stays the data source in a plain browser. The
packaged Electron app loads the same static build through its `app://bobrby/`
scheme and answers screens over IPC instead of HTTP (`desktop.md`).
`npm run build` runs `next build` followed by `npm run web:build` (which first
runs `scripts/web-assets.mjs` to put the OCR runtime in `web/public/`).

In the static entry (`web/src/main.tsx`) `chooseRuntime(...)` selects the data
runtime in priority order: Capacitor native (dynamic import of `./native`),
the packaged Electron preload bridge (`window.bobrbyApp`, via `desktopRuntime`
and `createDesktopAppDataClient` in `app/_data/desktop-client.ts`), then the
HTTP client. The desktop bridge types are in `lib/desktop-bridge.ts`: the
window calls one `invoke(method, payload)`; the main process serializes screen
clocks as ISO strings and returns `{ ok: true, value }` or
`{ ok: false, status, error }`, which the renderer turns back into
`AppDataError`/`TagRequestError` with the same statuses the routes used. The
Android native boot (`web/src/native.ts`) calls `bootCapacitorClient`
(database, migrations, reconciliation before the first render), publishes the
updater bridge as `window.bobrbyUpdater` (`publishUpdater`) and starts its
silent startup check on release builds (a `-dev` debug build has no updater
bridge at all), then returns `{ client, subscribeResume }`; `App` passes
them to `ViteRuntimeProvider` (which accepts a `client` prop, defaulting to the
HTTP client) and to `ResumeRefresh`, which uses `connectResume` to refresh the
current screen when the app returns to the foreground. A boot failure renders a
Russian error screen instead of the app (`android.md` §Shell and boot order).

`app/_data/app-data.ts` defines `AppDataClient`: the screens' whole vocabulary
(`sidebar`, `listPage`, `detailPage`, `listWindow`, `syncStatus`, `startSync`,
`setAutoSync`, `setTextScale`, `applyState`, `undo`, plus the `tags` client).
`app/_data/http-client.ts` is its HTTP implementation over `/api/screen/*` and
the existing action routes; failures throw `AppDataError` with the HTTP status
(or 0 for a network failure), and `errorStatus` extracts it for the Russian
error words. `AppDataError` 404 from `detailPage` becomes `null`. No component
calls `fetch` to `/api/...` directly or imports `next/*`; `tests/ui-boundary.test.ts`
guards `app/_components`, `app/_ui` and `app/_data`.

`app/_ui/runtime.tsx` is the per-shell `AppRuntime` context:
`client`, `refresh()`, `version`, `pathname`, `searchParams`, `navigate(href,
{replace})` and `href(path)` (an anchor adapter: identity in Next, `#` +
internal path in the hash-routed SPA). `AppLink` in `app/_ui/app-link.tsx`
passes internal paths through that adapter and leaves external, `mailto:`,
`tel:` and anchor links unchanged; attribute order is kept. Components read the
context with `useRuntime()`; without a provider (SSR tests) the default runtime
uses the HTTP client, no-op refresh/navigation, pathname `/` and an empty query.
`app/next-runtime.tsx` is the Next provider (Next router for navigate/refresh,
plain paths, HTTP client) wrapped around the frame in `app/layout.tsx`.
`web/src/runtime.tsx` is the Vite provider: `HashRouter` context, `refresh()`
bumping a version, `href(path)` = `#` + path, `parseListParams` and `hashHref`.
The Next pages (`app/page.tsx`, `app/vacancy/[id]/page.tsx`, `app/about/page.tsx`,
`app/not-found.tsx`) are thin server wrappers over `ListScreen`,
`DetailScreen`, `AboutScreen` and `NotFoundScreen` in `app/_components/`.

The Vite routes in `web/src/routes/` load their models through `useLoaded` and
`loadedView` in `web/src/use-loaded.ts`: the previous data stays on screen while
a refresh is in flight, only the newest request applies its answer, and a failed
reload replaces the screen with the Russian error and «Повторить» even when
older data exists. `ListRoute` reads its list parameters from the live hash
(`hashSearch` in `web/src/runtime.tsx`), because the feed writes `?shown=` with
native `replaceState`, which the hash router does not hear; a refresh after a
mark therefore re-reads the same depth. `Frame` in `web/src/app.tsx` loads the
sidebar and applies the saved text scale (`--text-scale`) and theme
(`data-theme`) to `<html>`, remembering the theme in `localStorage`, which
`web/index.html` reads before the bundle boots to avoid a light flash;
`AboutRoute` sets the document title. `ScrollToTop` in the same file scrolls to
the top on a forward navigation (`shouldResetScroll` in `web/src/scroll.ts`),
remembers each screen's place by its address without `shown` (`scrollAddress`)
and on back/forward keeps asking for that place until the freshly loaded screen
is tall enough; the first mount does nothing. `AppLink` routes an unmodified
internal left click through `navigate` in the SPA (`clientNavigation` on the
runtime; modified clicks, new tabs and external URLs stay with the browser), so
hash navigations are pushes with their own keys. After a mutation `refresh()`
bumps the version so both the sidebar and the current screen re-read in place
without losing scroll or `?shown=`.

### Phone layout

At `max-width: 48rem` the sidebar becomes a compact sticky top bar
(`.sidebar-mobile-bar`): a `.sidebar-mobile-row` holds the brand, the count and
a «Меню» button
(`aria-controls="sidebar-panel"`, `aria-expanded`) that opens the same panel as
a fixed left drawer (`.sidebar-panel`, backdrop, «Закрыть», Escape, focus back
to «Меню», body scroll locked; a pathname change closes it; Escape closes it
only when no modal `<dialog>` owns the key — `closesDrawerOnEscape` in
`app/_ui/escape.ts`). Under that row, while a crawl runs (`watch.current` is
not null), `CrawlStrip` (`app/_components/crawl-strip.tsx`) shows a thin
progress bar and one line from `crawlStripLine` — «Обновляю: 7 из 19 страниц ·
37%», «Распознаю контакты: 12 из 40 · 30%», or «Обновляю: читаю первую
страницу» with a moving bar while the page count is unknown; a press opens the
drawer. The strip is hidden on desktop (`.crawl-strip { display: none }`),
where the sidebar panel already shows the crawl; like the panel's bar, its
motion is kept under `prefers-reduced-motion`. The desktop
breakpoint at `60rem` still stacks the full column for tablet widths. Phone
rules also shrink the frame padding, wrap tabs and chips, enlarge touch targets
(card checkbox, tag remove/add, action buttons, dialog buttons), cap the undo
chips to the strip, fix the bulk bar to both edges with wrapping actions, fit
tag menus/windows to the viewport, keep detail images inside the width and
allow long words in titles, contacts, descriptions and about text to break.

## Routes

The handlers and pages are thin adapters: they parse the request, take
`getRepositories()` from `lib/repositories.ts` (the desktop repositories for the
open database) and hand them to a core use case. No route reads or writes
SQLite directly any more.

| Route | Method | Purpose | Status |
|---|---|---|---|
| `/api/state` | POST | set a status, save a note, hide or restore an employer | Implemented (Phase 6) |
| `/api/sync` | POST | start a sync (spawns the detached process) | Implemented (Phase 8) |
| `/api/sync/status` | GET | current run, last runs and the auto-refresh switch | Implemented (Phase 8) |
| `/api/settings` | POST | turn the automatic refresh on or off, pick the text size or the theme | Implemented (Phase 8) |
| `/api/list` | GET | one page of the list for the endless scroll | Implemented (Phase 10) |
| `/api/tags` | GET | the tag dictionary with its vacancy counts | Implemented |
| `/api/tags` | POST | create a tag (optionally on one card), rename, recolour, delete | Implemented |
| `/api/screen/list` | GET | the whole list screen model plus the server clock, for the static UI | Implemented (Phase 13) |
| `/api/screen/sidebar` | GET | the sidebar model plus the server clock, for the static UI | Implemented (Phase 13) |
| `/api/screen/detail` | GET | one vacancy with contacts plus the server clock; 404 for a missing id | Implemented (Phase 13) |

`GET /api/screen/list` takes the page's own `tab`, `shown`, `q`, `tags` and
`tagsMode` and answers `200 {model: ListPageState, now}`; `GET
/api/screen/sidebar` answers `200 {model: SidebarState, now}`; `GET
/api/screen/detail?id=<digits>` answers `200 {model: DetailPageState, now}` or
`404 {error: "vacancy not found"}`. All three are `force-dynamic` with
`cache-control: no-store` and call the same `build*` core use cases as the Next
pages.

`GET /api/list` takes `tab` (unknown values fall back to «Без метки», as on the
page), `q` (the search word, parsed like the page's own), `tags` and `tagsMode`
(parsed like the page's own, with unknown ids dropped), `offset` (missing is
the start) and `limit` (missing is one page, anything above 200 is clamped), and
answers `200 {items, total}` with `cache-control:
no-store`. A non-numeric, fractional, negative or zero `offset`/`limit` is a
`400 {"error"}` naming the parameter, so a caller typo never quietly serves the
first page again. `listWindow` in `core/use-cases/list-window.ts` parses those
parameters and reads the window through the repositories.

`POST /api/sync` answers `202 {"ok":true,"pid"}` when the process was spawned,
`409 {"error":"sync already running","currentRunId"}` when a live run holds the
lock, and `500 {"error"}` when the process could not start. The lock check here
is only a courtesy: the database lock inside the child is the real guard.
`GET /api/sync/status` is `force-dynamic` with `cache-control: no-store` and
answers `{autoSyncEnabled, autoSyncDue, current, last, lastCompleted}`.
`POST /api/settings` takes exactly one of three bodies and answers `200` with the
value it stored or `400 {"error"}`:

| Body | Answer | What it changes |
|---|---|---|
| `{"autoSync": boolean}` | `{"ok":true,"autoSync"}` | the automatic refresh |
| `{"textScale": percent}` | `{"ok":true,"textScale": percent}` | the text size, a whole percent from `parseTextScale`'s grid (90–150 step 5) |
| `{"theme": id}` | `{"ok":true,"theme": id}` | the palette id from `parseTheme` (`light`, `dark-paper`, `graphite`, `midnight`, `twilight`, `cocoa`, `sea-mist`) |

A body with both keys, a spare key, a percent off the grid or an unknown theme
is a 400: a broken caller must not be able to stretch the page or repaint it
with a palette that does not exist.

`POST /api/state` takes exactly one command and answers
`200 {"ok":true}`, `400 {"error":"…"}` for a rejected body, `404` for an id the
database does not hold and `409` for an employer hide on a vacancy without a
UNP. The seven bodies are `{"action":"status","id","status"}`,
`{"action":"status-many","ids","status"}`, `{"action":"note","id","note"}`,
`{"action":"hide-employer","id"}`, `{"action":"unhide-employer","unp"}`,
`{"action":"tag-add","id","tagId"}` and `{"action":"tag-remove","id","tagId"}`.
The two tag bodies write no undo chip: one chip per vacancy belongs to the mark,
and a tag press is undone by pressing again.
`status-many` carries 1…`BULK_MAX_IDS` (5000) positive ids without repeats,
applied in one transaction: every card is read first, so a single unknown id
answers 404 with nothing written. `parseStateCommand` in `core/use-cases/state-commands.ts`
(re-exported by `lib/state.ts`) requires precisely the keys of the named action
— an extra or missing field is a
400, so a caller typo never half-writes — checks the type of each value, and
trims a note (an empty one becomes `null`, more than `NOTE_MAX_LENGTH` = 2000
characters is rejected). `applyStateCommand` runs the command in one repository
transaction and leaves one chip in `action_log` for every change that actually
changed something
(see `data-model.md`); a note leaves none. There is no authentication: the app
is bound to the owner's machine.

`POST /api/tags` takes exactly one dictionary command and answers `201 {tag}` for
`{"action":"create","name","color"}` (with an optional `"vacancyId"`, which
attaches the new tag to that card), `200 {tag}` for
`{"action":"update","id","name","color"}`, `200 {"ok":true}` for
`{"action":"delete","id"}`, `400 {"error"}` for a rejected body, `404` for an
unknown tag or vacancy and `409` for a name the dictionary already holds under
its case- and `ё`-folded key. Deleting writes the `tag-delete` chip of the undo
strip (see `data-model.md`). The commands live in
`core/use-cases/tag-commands.ts`; a colour is one of the eight palette keys, and
`core/domain/tags.ts` (re-exported by `lib/tags.ts`) holds them, the name's
rules and the words of a failure.

`POST /api/undo` takes exactly `{"id": number}` and answers `200 {"ok":true}`,
`400 {"error"}` for any other body (a spare field, a string id, a fraction),
`404` for a chip that is already gone and `409` when a deleted tag's name has
been created again in the meantime. `parseUndoId` (re-exported by
`lib/state.ts`) checks the body; `undoAction` in `core/use-cases/undo.ts`
applies the inverse in one transaction and deletes the chip, and the undo itself
is never logged.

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
