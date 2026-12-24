# Device sync between desktop and Android

Covers: `core/domain/device-sync.ts`, `core/ports/device-sync.ts`,
`core/use-cases/device-sync.ts`, `adapters/desktop/device-sync.ts`,
`adapters/capacitor/device-sync.ts`, `adapters/capacitor/device-sync-client.ts`,
`adapters/capacitor/device-sync-http.ts`, `adapters/capacitor/discovery.ts`,
`electron/device-sync-server.ts`, `electron/device-sync-discovery.ts`,
`electron/device-sync-controller.ts`, `electron/quit-dialogs.ts`,
`lib/device-sync-types.ts`, `lib/device-sync-view.ts`,
`app/_ui/device-sync.ts`, `app/_components/device-sync-screen.tsx`,
`app/_components/device-sync-progress.tsx`, `app/_components/device-sync-strip.tsx`,
`BobrbyDiscoveryPlugin.java`.
Read when: changing the sync protocol, the merge rules, the desktop receiver,
the phone client, the merge-or-replace choice on the first sync, the progress
and report shown during and after a sync.

Status: implemented (Phase 17, the owner's layer; Phase 18, the catalogue;
protocol 3, progress and report 2026-12-22).

## What travels

The sync runs over the home Wi-Fi, no account and no internet. Three groups
of data are kept apart:

| Group | Tables | Direction |
|---|---|---|
| Owner layer | `vacancy_state`, `employer_hidden`, `tags`, `vacancy_tags` | both ways, later edit wins |
| Catalogue | `vacancies`, `vacancy_contacts`, `contact_images`, `ocr_cache` | both ways, missing rows only |
| Local | `sync_runs`, `action_log`, `settings` | never sent; `action_log` is wiped when this side is replaced |

A **stub** is the minimal vacancy row (`content_hash = 'stub'`, empty
descriptions) that travels with owner data for a vacancy the other side does
not know: the mark lands on a visible card, and a real row from a later crawl
always replaces it. `buildOwnerPackage` sends stubs only for ids the peer
lacks and that appear in its state or tag links, and never for ids whose
full row travels in the same package.

The catalogue travels as full vacancy rows (`VacancyRow`), their contacts
(`ContactRow`) and OCR cache rows (`OcrCacheRow`), without image bytes. The
phone sends the rows the desktop lacks (a missing vacancy, or one the desktop
has only as a stub) and the OCR rows the desktop lacks or has in a weaker
state; contacts travel with the full vacancies they belong to. The desktop
answers with the rows the phone's inventory lacks. Contact images travel
separately in batches of up to 100 (`IMAGE_BATCH_LIMIT`).

## Identity, pairing and discovery

- Each installation stores `device-id` and `device-name` in `settings`
  (`resolveDeviceInfo`: a random UUID and a default name).
- The desktop receiver shows a six-digit code while the sync window is open.
  The code lives five minutes (`codeTtlMs`) and allows five wrong attempts;
  after them, or after expiry, pairing is closed until a new code is issued
  or the window is reopened.
- `POST /pair` with the right code answers a random token; the desktop stores
  `sha256(token)` in `sync_devices.token_hash`, the phone stores the token
  itself in its own row. Every other call carries `Authorization: Bearer <token>`.
- Pairing a device a second time replaces its row; "Забыть" (`forget` /
  `deviceSync.forget`) deletes the row on that side. A phone whose token the
  desktop no longer knows (401/403 «не спарено») drops its pairing row on the
  next sync, keeps `sync-address:<id>` and opens the pairing form prefilled
  with that address, showing «Компьютер больше не узнаёт этот телефон —
  введите новый код с компьютера». Pairing loss, a successful pairing and
  "Забыть" clear the phone's cached discovery list so an old port cannot be
  tapped back into the address field.
- Pairing refusals name the next step: a wrong code reads «Код неверен —
  проверьте код на компьютере», an expired code or five failed attempts tell
  the owner to press «Новый код» on the computer.
- Discovery: the desktop answers `bobrby-sync:ping` on UDP port 47812 with
  `bobrby-sync:pong:{port,name,protocol,id}` (`startDiscoveryResponder`). The
  phone's `BobrbyDiscoveryPlugin` broadcasts the ping to `255.255.255.255` and
  every interface broadcast address; if the network blocks broadcast, the
  owner types `host:port` by hand. When a pong carries the id of the paired
  computer, the phone refreshes its saved `sync-address:<id>` and the paired
  screen's «Найти компьютер заново» re-runs discovery, so a new DHCP address
  does not need a new pairing. A sync whose saved address stops answering
  (transport failure, status 0) runs discovery once itself: a pong with the
  paired id and a different address updates `sync-address:<id>` and the sync
  is retried once; otherwise the original failure is shown.

## Protocol (v3, prefix `/device-sync/v1`)

The client (Android) drives every call; the desktop never connects out.
Bodies are JSON; requests may be gzip-encoded, answers are gzipped when the
request accepts gzip. Body limit 8 MB. Protocol 2 added the catalogue; protocol
3 added the sync session — `/status`, `/progress`, `/receipt`, named phases
and the lost-phone timer. The prefix stayed `/device-sync/v1`, so an older app
gets the «Обновите приложение» refusal.

| Endpoint | Auth | Body | Answer |
|---|---|---|---|
| `GET /ping` | no | — | `{app, protocol, schemaVersion, device, pairingOpen, serverTime}` |
| `POST /pair` | no | `{protocol, schemaVersion, code, device}` | `{token, device, serverTime}` |
| `POST /inventory` | yes | `{protocol, schemaVersion, inventory}` | `{protocol, schemaVersion, inventory, serverTime}` |
| `GET /status` | yes | — | `{protocol, schemaVersion, serverTime, phase, progress, peerProgress}` |
| `POST /progress` | yes | `{stage, done, total}` | `{status:"ok"}` |
| `POST /exchange` | yes | `{protocol, schemaVersion, mode, inventory, package}` | `{status, package, summary, serverTime}` (or 202 awaiting confirmation) |
| `GET /images?hashes=h1,h2,…` | yes | — | `{images: [{hash, bytesBase64}]}` (up to 100 hashes; unknown hashes are absent) |
| `POST /images` | yes | `{images: [{hash, bytesBase64}], total}` | `{status, stored}` (up to 100 images; inserts missing, never overwrites) |
| `POST /receipt` | yes | `{ok, summary, error, durationMs}` | `{status:"ok", report}` (report null on a failed receipt) |

`inventory` is `{vacancies: [{externalId, lastSeenAt, contentHash,
removedAt}], images: [hash], ocr: [{imageHash, engine, valid, attempts}],
ownerUpdatedAt}` and lists every row the device has, stubs included.
`package` is an `OwnerPackage`: `{protocol, device, generatedAt, stubs,
vacancies, contacts, ocrCache, state, hidden, tags, links, tombstones}`.
A wrong token answers 401/403; a different `protocol` or `schemaVersion`
answers 409 with a Russian message starting «Обновите приложение». `mode` is
`merge` (default), `server-source` or `client-source`.

### Sync session

The receiver owns one sync session at a time (`ActiveSync`): the device that
started it, the desktop's applied summary, the phone's reported progress and
the hashes still to send. `phase` in `GET /status` is one of `idle`,
`receiving` (applying the phone's package), `building` (building the reply),
`images-in`, `images-out`, `awaiting-confirm`, `waiting-phone`, `done`,
`error`. `progress` is the desktop's own stage, `peerProgress` is the phone's
last `POST /progress`.

- A second phone sending `/exchange` while a session is active answers 409
  «Подождите: компьютер уже синхронизируется с другим телефоном»; the first
  sync is untouched. A repeated `/exchange` from the same phone starts its
  session over (idempotent), except a confirmed `client-source` request,
  which resumes from its held package.
- `POST /exchange` no longer ends a sync: it records the desktop's applied
  summary (`ownSummary`; zeros for `server-source`), the phone's inventory
  (for `images-out` progress) and enters `waiting-phone`.
- `POST /progress` reports on an existing session (or arrives before
  `/exchange` starts one); it never creates a session, so a late report after
  «Готово» or a lost phone cannot revive the progress. A late report after a
  finished or failed sync is ignored so it cannot leave a stale stage for the
  next sync. A second phone's `/progress` during another phone's session
  answers 409 «Подождите: компьютер уже синхронизируется с другим телефоном».
  `POST /images` and
  `GET /images` need an active session (otherwise 409 «Синхронизация не идёт»),
  so a late upload can never revive progress after «Готово». `POST /images`
  emits `upload` progress and adds the stored images
  to `ownSummary.images` (they belong to the phone → desktop side of the
  report); `GET /images` marks the hashes the phone lacked and emits
  `download` progress (`done/total`). `POST /progress`, `POST /receipt` and
  `POST /images` carry `protocol` and `schemaVersion` and get the same 409
  «Обновите приложение» check as the other bodies (`GET /images` has no body).
- Stages are `inventory`, `exchange`, `upload` (phone → PC images), `apply`,
  `download` (PC → phone images). The phone reports each of its stages with
  `POST /progress` (best-effort, failures ignored) and polls `GET /status`
  every ~0.7 s while it waits for a long `/exchange` (and during the
  `client-source` confirmation loop), forwarding the computer's phase to its
  screen.
- `POST /receipt` closes the session. A successful receipt builds the
  `SyncReport` (`completedAt`, `durationMs` from the receipt, `toPhone` = the
  receipt summary, `toDesktop` = `ownSummary`, `warning`/`error`/`lost`) and
  emits `done`; the receipt answer carries the same report so both screens
  store one object. A failed receipt (`ok:false, error`) emits `failed` with
  that message and nothing is saved as the last report. A receipt outside a
  session answers 409.
- Lost timer: while a session is active and no authenticated request of that
  phone arrives for 30 s (`lostTimeoutMs`), the receiver clears the session
  (and any pending replace) and emits `lost`; the controller shows «Связь с
  телефоном потеряна — телефон больше не отвечает» and returns to waiting.
  The receiver stays open and a new sync works at once. While a long local
  step runs on the phone (building the package, applying a full replace), the
  phone pings `GET /status` every 10 s (`KEEPALIVE_MS`) so the lost timer does
  not fire on a working phone.
- When the owner does not answer a held `client-source` replace within the
  timeout, the server clears the pending request, emits `failed` «Телефон не
  дождался подтверждения замены» and answers 408; the controller clears the
  «подтвердить» box and, if the owner had left the screen, closes the
  receiver. A `progress` event may carry `null`: the desktop paused its own
  work and waits for the phone («Ожидаю телефон…» with the moving bar).
- `status()` reports `code`, `expiresAt`, `pairingOpen`, `blocked` (five
  wrong codes), `expired` and `busy`. `newCode()` issues a fresh six-digit
  code with a new five-minute expiry, resets the wrong-attempt counter and
  keeps the receiver open (`deviceSync.newCode`).

### The report

`SyncReport` (`core/domain/device-sync.ts`) is the same object on both
screens: `toPhone` is what the phone applied from the computer (including
the images it downloaded), `toDesktop` is what the computer applied from the
phone plus the images the phone uploaded. `lib/device-sync-view.ts` turns it into text: headline «Готово за
1 мин 12 с» (or «Не удалось за …» / «Связь потеряна за …»), then
«Компьютер → телефон: …» and «Телефон → компьютер: …» with counters in a fixed
order (вакансии = vacancies + stubs, контакты, картинки, метки и заметки,
теги, привязки тегов, скрытые работодатели, OCR, «пропущено N» only when
N > 0); empty categories are omitted; a direction with nothing reads
«изменений нет»; both empty reads «Изменений нет — устройства уже совпадали».

Both sides persist the finished report in `settings` under
`last-sync-report` (`LAST_SYNC_REPORT_KEY`, JSON, `parseSyncReport` tolerates
broken JSON as no report). Failed and lost syncs are not persisted. The
desktop controller loads it on first `state()`; the phone bridge on first
`state()`. It is shown on the idle sync screen under «Прошлая синхронизация».

Progress percent (`syncPercent`) uses stage weights: inventory 5, exchange 25,
upload 20, apply 20, download 30. Stages without a counter (inventory,
exchange, apply, a single-image batch) show the moving indeterminate bar.
`formatDuration` gives «8 с», «1 мин 12 с», «2 мин»; `formatElapsed` gives the
running clock «0:14», «1:05». Stage lines: phone `progressLine` (Сверка
данных…, Обмен данными…, Отдаю картинки: N из M, Сохранение данных…, Принимаю
картинки: N из M), desktop `hostProgressLine` (Принимаю картинки for upload,
Отдаю картинки for download), the phone's reported activity on the desktop
`phoneActivityLine` (Телефон готовит данные…, Телефон сохраняет данные…,
Телефон отдаёт/принимает картинки: N из M) and the computer's live phase on
the phone `serverActionLine` (Компьютер сохраняет данные…, Компьютер собирает
данные для телефона…, Компьютер принимает/отдаёт картинки…, Ждём
подтверждения на компьютере…, Компьютер ждёт телефон…).

`SyncProgress` from the phone's `onProgress` keeps the stage names above
(`upload`/`download` replaced the old `images`).

## Merge rules

Rows are matched by natural keys, never by local integer ids. Timestamps are
ISO 8601 UTC strings compared as text. The pure rules live in
`core/domain/device-sync.ts`, the SQL in both device-sync adapters.

- `vacancies` (`pickVacancy`) — match `external_id`. A stub always loses to a
  real row, whatever the timestamps say. Between two real rows the newer
  `last_seen_at` wins the mutable fields; `first_seen_at` is the earliest of
  the two; `removed_at` comes from the newer row (null when it was seen alive
  after the local removal, and its own value when it was archived again).
- `vacancy_contacts` (`pickContact`) — match `(external_id, kind, image_hash)`.
  A non-null `value` wins; then `valid = 1`; otherwise the local row stays.
  Contacts of a vacancy absent locally are skipped.
- `ocr_cache` (`pickOcrCache`) — match `(image_hash, engine)`. `valid = 1`
  wins; when both are invalid the higher `attempts` wins; a tie keeps local.
  Engine keys stay apart (desktop and phone engines differ), while the
  recognised text itself travels on the contact rows.
- `contact_images` (`applyImages`) — match `image_hash`; insert when missing,
  never overwrite. Images move only as base64 in `GET`/`POST /images`.
- `vacancy_state` — match `external_id` (through the vacancy row); the newer
  `updated_at` wins, equal keeps the local row. `status = 'none'` with no note
  is a real row and travels as an unmark.
- `employer_hidden` — match `unp`; the newer `created_at` wins. A newer
  `sync_tombstones` row `(employer, unp)` deletes the hide (unhide travels).
- `tags` — match `name_key` (case- and ё-folded); the newer `updated_at` wins,
  a local tag keeps its id. A rename is a tombstone for the old `name_key`
  plus the new tag row, so the old name does not come back.
- `vacancy_tags` — match `(external_id, tag name_key)`; the newer
  `created_at` wins; a tombstone `(vacancy-tag, externalId:nameKey)` detaches.
- `sync_tombstones` — `(entity, key, deleted_at)`, entity in `employer`, `tag`,
  `vacancy-tag`, `tag-alias`, `tag-alias-break`; the newest `deleted_at` per
  key is kept. Owner
  actions write them in the same step as the delete (`deleteTag`,
  `unhideEmployer`, detaching `setVacancyTag`, the old key of `updateTag`), and
  the inverse action clears it.
- **Tag renames and aliases.** `updateTag` writes a `tag` tombstone for the old
  `name_key` and a `tag-alias` tombstone whose key is
  `JSON.stringify([oldKey, newKey])`. `tagAliasGroup` treats every name joined
  by aliases as one identity: a `tag` or `vacancy-tag` tombstone arriving under
  an old name is mapped to the current name (and stored under it too), and
  lookups of tombstone or link for a name consider all its aliases. So a
  detach or a tag deletion sent by a device that still knows the old name
  reaches the renamed tag, and a tag created anew after a deletion is newer
  than the old tombstone. A `tag-alias-break` row (key the same
  `[oldKey, newKey]` JSON, written by `createTag` and by a rename into a name
  from an alias group) retires pairs at or before its time
  (`activeTagAliases`), so a fresh tag under an old name never inherits the
  renamed tag's deletions.
- A repeated `hideEmployer` refreshes `created_at`, so the later edit wins as
  everywhere else.
- A state row whose vacancy is neither local nor stubbed is skipped and
  counted in `summary.dropped`.
- The catalogue is applied before the owner layer in the same transaction.
- `summary` counts rows written: `{stubs, vacancies, contacts, images, ocr,
  state, hidden, tags, links, dropped}`. A repeated package reports zeros.
- **The phone applies a package in batches.** `adapters/capacitor/device-sync.ts`
  reads the affected tables once, applies the same `pick*` rules in memory, and
  writes new and changed vacancies, contacts, OCR rows, owner states, hidden
  employers, tags and links with chunked multi-row upserts; stubs use one
  multi-row insert, and `applyImages` inserts pictures in multi-row
  `INSERT OR IGNORE` batches bounded by rows and bytes (100 rows or 512 KiB).
  Only the rarely used tombstone aliases still run row by row. A catalogue-sized
  package therefore crosses the SQLite bridge in a few dozen calls instead of
  thousands; row contents and counts match the desktop adapter, which keeps
  its synchronous per-row loops, and the parity test compares every table.

## First sync: merge or replace

When the phone's paired device has `lastSyncAt === null` the screen asks what
to do (`DeviceSyncGuestBridge`):

- **Объединить данные** — `mode: "merge"`.
- **Заменить данные на телефоне данными с компьютера** — `mode:
  "server-source"`: the desktop ignores the phone's rows and sends its full
  package (`buildOwnerPackage(..., {full: true})` — every vacancy, stub,
  contact and OCR row); the phone applies it with `applyOwnerPackage(...,
  {replace: true})` and then downloads all images named in the desktop's
  inventory.
- **Заменить данные на компьютере данными с телефона** — `mode:
  "client-source"`: the phone sends its full package and, once accepted, all
  its images. The desktop holds the request (`202 {status:
  "awaiting-confirmation"}`), emits `pending-replace` to the window, and
  applies the phone's package with `replace: true` only after the owner presses
  «Подтвердить» (`answerReplace(true)`). «Отклонить» answers 403 on the next
  poll; no answer within 60 s answers 408 and emits `failed` (see Sync
  session), clearing the held request. The phone polls every 2 s for up to a
  minute (`REPLACE_POLL_MS`, `REPLACE_TIMEOUT_MS`).

A replace wipes `vacancy_state`, `employer_hidden`, `vacancy_tags`, `tags`,
`sync_tombstones`, `action_log` and the catalogue (`vacancy_contacts`,
`vacancies`, `contact_images`, `ocr_cache`) on the target and inserts the
source's data without merging; the source is untouched. `settings` and
`sync_runs` stay with the device. "Заменить данные…" on the phone reopens the
same choice later.

## Clock skew

Exchange answers carry `serverTime`. A difference above five minutes from the
phone's clock (or reverse, on the desktop) raises a warning in the report
(`warning`, `clockSkewMinutes`); the sync still runs.

## UI

- Desktop: «Синхронизация» in the sidebar footer opens `/sync`
  (`DeviceSyncScreen`, role host). Every state sits in `.device-sync-card`
  cards with the shared `.device-sync-button` kinds (primary, secondary,
  danger, danger-quiet). Idle: «Принимать телефон», the hint, the last sync
  time and the saved `lastReport` card («Прошлая синхронизация») with
  direction blocks and count chips. Waiting: the code block with the countdown
  «Код действует ещё 4:32», or «Код истёк» / «Слишком много неверных попыток»
  with the primary «Новый код»; a separate manual-address block; the shared
  `DeviceSyncProgress` card (stage line, percent, «идёт 0:14», the phone's
  reported activity); a warning card for a pending replace with «Подтвердить»
  (danger) / «Отклонить»; done with the report card. The paired phones card
  shows «Забыть» at rest and replaces it with «Забыть телефон «…»?» /
  «Забыть» / «Отмена» after the first click. `ReportBlock` renders
  `reportBody` (`lib/device-sync-view.ts`): two labelled direction blocks with
  `.device-sync-count` chips or «изменений нет». A plain browser without
  `window.bobrbyApp` says sync is available in the apps. The Next dev page
  `app/sync/page.tsx` does the same.
- Leaving `/sync` does not abort a running sync: the unmount calls
  `leave()` (`deviceSync.leave`). The controller sets `autoClose` when a sync
  is busy, and once the sync settles (`done`/`failed`/`lost`) it stops the
  receiver; a `done` sync then sets `unseenReport` with `result` kept. While
  idle, `leave()` closes like `close()`. The screen calls `acknowledge()`
  (`deviceSync.acknowledge`) on mount, clearing `unseenReport`. The screen
  exports `syncScreenEntered` / `syncScreenLeft` for those two calls. A
  pending replace from the phone clears the previous `result`, `message` and
  `unseenReport` and returns the phase to `waiting`, so the old report is not
  shown under the confirmation box. When a sync settles on either role, the
  sync screen (or the sidebar strip, when the owner is on another screen)
  calls the runtime's `refresh()` so the sidebar counts and tags follow the
  new data.
- `DeviceSyncStrip` in the sidebar (hidden on `/sync` and when no bridge
  exists) polls `deviceSync.state` once a second: while `open` and phase
  `syncing` it shows the shared bar, `hostProgressLine`, percent and elapsed;
  while `unseenReport` it shows «Готово за …» with the report lines; clicking
  opens `/sync`. When the poll sees a running sync settle, the strip calls
  `refresh()` so the list behind it reloads even though the sync screen is not
  mounted.
- Quitting the program while a sync runs asks for confirmation:
  `quitDialogs({crawl, sync})` (`electron/quit-dialogs.ts`) returns the crawl
  warning first and then «Идёт синхронизация с телефоном»; `confirmQuit` in
  `electron/main.ts` shows them in order, «Отмена» returns to the window.
- `deviceSync.state` carries `progress`, `startedAt`, `peerActivity`,
  `codeExpired`, `codeBlocked`, `lastReport`, `unseenReport`; `result` is a
  `SyncReport | null`.
- Android: the same screen with role guest. `DeviceSyncGuestState` carries
  `progress`, `startedAt`, `peerActivity`, `serverPhase`, `result`
  (`SyncReport | null`, its `warning` inside), `lastReport`, `prefillAddress`,
  `message` and `messageTone` (`info` | `warning` | `error` | null). The guest
  bridge keeps the paired row in memory while a sync runs and `state()` returns
  the live progress without touching the database queue, so the phone screen
  keeps counting elapsed time and updating the stage while `applyOwnerPackage`
  / `applyImages` hold that queue. Unpaired: the two-step instruction, the
  search card («Найти компьютер» / «Ищу компьютеры…»), the found-computers list
  with a highlighted selected row, an empty-search hint, the «или ввести
  вручную» divider and a form with labels above the fields; `prefillAddress`
  fills the address after a pairing loss. Paired: the computer card with the
  last sync time, primary «Синхронизировать», secondary «Заменить данные…» and
  «Найти компьютер заново» / «Ищу компьютер…», the «Опасная зона» card with
  «Забыть компьютер» asking for confirmation, the shared `DeviceSyncProgress`
  with the phone's own stage line and `serverActionLine(state.serverPhase)`
  (or the computer's own progress line), the report block after a sync and
  «Прошлая синхронизация» when idle. The first-sync and replace choice uses
  radio cards (`merge` selected by default with «Рекомендуется»; replacements
  carry «Сотрёт данные телефона/компьютера» badges); «Продолжить» starts
  `merge` at once but opens a warning confirmation for either replacement, and
  only the confirm button calls `sync(mode)`. `ToneMessage` styles `info` as a
  calm notice, `warning` as a warm notice and `error` (or a missing tone) as
  the red error block. The boot (`bootFromDriver`) builds the guest bridge from
  the repositories, CapacitorHttp and the native discovery plugin;
  `web/src/native.ts` passes it to the app runtime.
- `electron/ipc-backend.ts` commands: `deviceSync.state`, `deviceSync.open`,
  `deviceSync.close`, `deviceSync.leave`, `deviceSync.forget`,
  `deviceSync.answerReplace`, `deviceSync.newCode`, `deviceSync.acknowledge`.
  The controller (`createDeviceSyncController`) owns the receiver and the UDP
  responder, persists the report, and closes both on explicit «Отменить»,
  after a sync settled when the owner had left, on window close and before
  quit.
- A failed guest sync stays in `DeviceSyncGuestState.message` with
  `messageTone: "error"` (the bridge does not also throw it), so the screen
  renders the error once; the pairing form still reports its own errors through
  the local `error` banner. «Адрес компьютера обновлён» carries `info`,
  «Компьютер не найден в сети» carries `warning`, and pairing loss carries
  `error`.
- Transport failures on the phone read «Компьютер не отвечает — проверьте, что
  на нём открыт экран «Синхронизация» и оба устройства в одной сети Wi-Fi.»
  instead of the raw platform error. A 409 «Синхронизация не идёт» (the
  computer lost the session or closed the receiver mid-sync) reads «Связь с
  компьютером прервалась — нажмите «Синхронизировать» ещё раз».

## Security

The receiver binds only while the sync window is open; port is ephemeral.
No TLS: the home LAN is trusted and the token is the protection. `ping` is
the only unauthenticated read and reveals only device name, protocol, schema
and whether pairing is open. Because the receiver speaks plain HTTP, the
Android manifest sets `android:usesCleartextTraffic="true"`; without it
Android 9+ refuses LAN requests with «Cleartext HTTP traffic … not
permitted». The controller shows the address of a real LAN adapter, never a
Hyper-V / WSL / Docker / VPN virtual one (`pickLanAddress`).

## Tests and checks

`tests/core-device-sync.test.ts`, `tests/core-device-sync-usecase.test.ts`,
`tests/core-device-sync-catalogue.test.ts`, `tests/device-sync-view.test.ts`,
`tests/helpers/device-sync-contract.ts` (run by
`tests/desktop-device-sync.test.ts` and `tests/capacitor-device-sync.test.ts`,
plus the cross-adapter equality test), `tests/device-sync-server.test.ts`
(including protocol 3: status, peer progress, receipt, lost timer, concurrent
phone refusal, `newCode`), `tests/device-sync-catalogue-integration.test.ts`,
`tests/device-sync-discovery.test.ts`,
`tests/desktop-device-sync-ipc.test.ts` (report persistence, leave/auto-close,
newCode, expiry, lost), `tests/quit-dialogs.test.ts`,
`tests/capacitor-device-sync-client.test.ts` (stages, status polling, receipt
retry and failure receipt, persisted report, pairing loss, discovery retry),
`tests/android-discovery-plugin.test.ts`, `tests/device-sync-screen.test.tsx`,
`tests/device-sync-screen-guest.test.tsx`, `tests/device-sync-strip.test.tsx`.
The contract suite also covers rename aliases (a detach or tag deletion sent
under the old name), the refreshed hide timestamp and the refreshed discovery
address. Verify with `npm test`, `npm run typecheck`, `npm run build`,
`npm run web:build`, `npm run android:sync`, `npm run android:debug` and the
phone checklist in the 2026-12-22 live-check plan.
