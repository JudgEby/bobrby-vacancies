# Device sync between desktop and Android

Covers: `core/domain/device-sync.ts`, `core/ports/device-sync.ts`,
`core/use-cases/device-sync.ts`, `adapters/desktop/device-sync.ts`,
`adapters/capacitor/device-sync.ts`, `adapters/capacitor/device-sync-client.ts`,
`adapters/capacitor/device-sync-http.ts`, `adapters/capacitor/discovery.ts`,
`electron/device-sync-server.ts`, `electron/device-sync-discovery.ts`,
`electron/device-sync-controller.ts`, `lib/device-sync-types.ts`,
`app/_ui/device-sync.ts`, `app/_components/device-sync-screen.tsx`,
`BobrbyDiscoveryPlugin.java`.
Read when: changing the sync protocol, the merge rules, the desktop receiver,
the phone client or the merge-or-replace choice on the first sync.

Status: implemented (Phase 17, the owner's layer). The catalogue part —
full vacancies, contacts, contact images and the OCR cache — is
**Planned (not implemented)** and is Phase 18 of `docs/ROADMAP.md`.

## What travels

The sync runs over the home Wi-Fi, no account and no internet. Three groups
of data are kept apart:

| Group | Tables | Direction |
|---|---|---|
| Owner layer | `vacancy_state`, `employer_hidden`, `tags`, `vacancy_tags` | both ways, later edit wins |
| Catalogue | `vacancies`, `vacancy_contacts`, `contact_images`, `ocr_cache` | Phase 17 sends only vacancy stubs (below); the full catalogue is Phase 18 |
| Local | `sync_runs`, `action_log`, `settings` | never sent; `action_log` is wiped when this side is replaced |

A **stub** is the minimal vacancy row (`content_hash = 'stub'`, empty
descriptions) that travels with owner data for a vacancy the other side does
not know: the mark lands on a visible card, and a real row from a later crawl
always replaces it. `buildOwnerPackage` sends stubs only for ids the peer
lacks and that appear in its state or tag links.

## Identity, pairing and discovery

- Each installation stores `device-id` and `device-name` in `settings`
  (`resolveDeviceInfo`: a random UUID and a default name).
- The desktop receiver shows a six-digit code while the sync window is open.
  The code lives five minutes (`codeTtlMs`) and allows five wrong attempts;
  after them, or after expiry, pairing is closed until the window is reopened.
- `POST /pair` with the right code answers a random token; the desktop stores
  `sha256(token)` in `sync_devices.token_hash`, the phone stores the token
  itself in its own row. Every other call carries `Authorization: Bearer <token>`.
- Pairing a device a second time replaces its row; "Забыть" (`forget` /
  `deviceSync.forget`) deletes the row on that side.
- Discovery: the desktop answers `bobrby-sync:ping` on UDP port 47812 with
  `bobrby-sync:pong:{port,name,protocol,id}` (`startDiscoveryResponder`). The
  phone's `BobrbyDiscoveryPlugin` broadcasts the ping to `255.255.255.255` and
  every interface broadcast address; if the network blocks broadcast, the
  owner types `host:port` by hand. When a pong carries the id of the paired
  computer, the phone refreshes its saved `sync-address:<id>` and the paired
  screen's «Найти компьютер заново» re-runs discovery, so a new DHCP address
  does not need a new pairing.

## Protocol (v1, prefix `/device-sync/v1`)

The client (Android) drives every call; the desktop never connects out.
Bodies are JSON; requests may be gzip-encoded, answers are gzipped when the
request accepts gzip. Body limit 8 MB.

| Endpoint | Auth | Body | Answer |
|---|---|---|---|
| `GET /ping` | no | — | `{app, protocol, schemaVersion, device, pairingOpen, serverTime}` |
| `POST /pair` | no | `{protocol, schemaVersion, code, device}` | `{token, device, serverTime}` |
| `POST /inventory` | yes | `{protocol, schemaVersion, inventory}` | `{protocol, schemaVersion, inventory, serverTime}` |
| `POST /exchange` | yes | `{protocol, schemaVersion, mode, inventory, package}` | `{status, package, summary, serverTime}` |

`inventory` is `{vacancies: [{externalId, lastSeenAt}], ownerUpdatedAt}` and
lists every vacancy id the device has, stubs included. `package` is an
`OwnerPackage`: `{protocol, device, generatedAt, stubs, state, hidden, tags,
links, tombstones}`. A wrong token answers 401/403; a different `protocol` or
`schemaVersion` answers 409 with a Russian message starting «Обновите
приложение». `mode` is `merge` (default), `server-source` or `client-source`.

`POST /exchange` in `merge` mode applies the phone's package, then builds the
desktop's package with stubs for the ids the phone lacks; both sides touch
`last_sync_at` after applying (the server after the exchange, the phone after
applying the reply). Every merge is idempotent, so a retried exchange changes
nothing the second time.

## Merge rules

Rows are matched by natural keys, never by local integer ids. Timestamps are
ISO 8601 UTC strings compared as text. The pure rules live in
`core/domain/device-sync.ts`, the SQL in both device-sync adapters.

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
- `summary` counts rows written: `{stubs, state, hidden, tags, links, dropped}`.
  A repeated package reports zeros.

## First sync: merge or replace

When the phone's paired device has `lastSyncAt === null` the screen asks what
to do (`DeviceSyncGuestBridge`):

- **Объединить данные** — `mode: "merge"`.
- **Заменить данные на телефоне данными с компьютера** — `mode:
  "server-source"`: the desktop ignores the phone's rows and sends its own
  package; the phone applies it with `applyOwnerPackage(..., {replace: true})`.
- **Заменить данные на компьютере данными с телефона** — `mode:
  "client-source"`: the desktop holds the request (`202 {status:
  "awaiting-confirmation"}`), emits `pending-replace` to the window, and
  applies the phone's package with `replace: true` only after the owner presses
  «Подтвердить» (`answerReplace(true)`). «Отклонить» answers 403 on the next
  poll; no answer within 60 s answers 408. The phone polls every 2 s for up to
  a minute (`REPLACE_POLL_MS`, `REPLACE_TIMEOUT_MS`).

A replace wipes `vacancy_state`, `employer_hidden`, `vacancy_tags`, `tags`,
`sync_tombstones` and `action_log` on the target and inserts the source's
owner data without merging; the source is untouched. `settings`, `sync_runs`
and the catalogue stay with the device (Phase 18 extends replace to the
catalogue). "Заменить данные…" on the phone reopens the same choice later.

## Clock skew

Exchange answers carry `serverTime`. A difference above five minutes from the
phone's clock (or reverse, on the desktop) raises a warning in the outcome
(`warning`, `clockSkewMinutes`); the sync still runs.

## UI

- Desktop: «Синхронизация» in the sidebar footer opens `/sync`
  (`DeviceSyncScreen`, role host) with four states: idle with «Принимать
  телефон», the last sync time and the paired phones with «Забыть»; waiting
  with the code, expiry and the manual address; the pending-replace box; done
  with the summary «Готово: Метки: N, теги: N, скрытые работодатели: N,
  вакансии: N». A plain browser without `window.bobrbyApp` says sync is
  available in the apps. The Next dev page `app/sync/page.tsx` does the same.
- Android: the same screen with role guest; the boot (`bootFromDriver`)
  builds the guest bridge from the repositories, CapacitorHttp and the native
  discovery plugin; `web/src/native.ts` passes it to the app runtime.
- `electron/ipc-backend.ts` commands: `deviceSync.state`, `deviceSync.open`,
  `deviceSync.close`, `deviceSync.forget`, `deviceSync.answerReplace`. The
  controller (`createDeviceSyncController`) owns the receiver and the UDP
  responder and closes both on «Отменить», when the host screen unmounts (the
  owner left `/sync`), on window close and before quit.
- A failed guest sync stays in `DeviceSyncGuestState.message` (the bridge
  does not also throw it), so the screen renders the error once; the pairing
  form still reports its own errors through the local `error` banner.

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
`tests/helpers/device-sync-contract.ts` (run by `tests/desktop-device-sync.test.ts`
and `tests/capacitor-device-sync.test.ts`, plus the cross-adapter equality
test), `tests/device-sync-server.test.ts`,
`tests/device-sync-discovery.test.ts`,
`tests/desktop-device-sync-ipc.test.ts`,
`tests/capacitor-device-sync-client.test.ts`,
`tests/android-discovery-plugin.test.ts`,
`tests/device-sync-screen.test.tsx`,
`tests/device-sync-screen-guest.test.tsx`. The contract suite also covers
rename aliases (a detach or tag deletion sent under the old name), the
refreshed hide timestamp and the refreshed discovery address. Verify with `npm test`,
`npm run typecheck`, `npm run build`, `npm run android:sync`,
`npm run android:debug` and the phone checklist in the Phase 17 plan.
