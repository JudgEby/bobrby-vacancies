import {
  DEVICE_SYNC_PROTOCOL,
  isStubRow,
  type ContactRow,
  type DeviceInfo,
  type OcrCacheRow,
  type OwnerPackage,
  type StubVacancy,
  type StateRow,
  type HiddenRow,
  type TagRow,
  type LinkRow,
  type TombstoneRow,
  type SyncInventory,
  type SyncMetadata,
  type TombstoneEntity,
  type VacancyRow,
} from "../domain/device-sync";

import type { DevicePlatform } from "../domain/device-sync";
import type { SettingsRepository } from "../ports/repositories";

export interface PackageParts {
  stubs: StubVacancy[];
  vacancies?: VacancyRow[];
  contacts?: ContactRow[];
  ocrCache?: OcrCacheRow[];
  state: StateRow[];
  hidden: HiddenRow[];
  tags: TagRow[];
  links: LinkRow[];
  tombstones: TombstoneRow[];
}

/**
 * This device's identity for sync: a random id and a display name kept in
 * `settings`, created on first use so both platforms follow the same rule.
 */
export async function resolveDeviceInfo(
  settings: SettingsRepository,
  platform: DevicePlatform,
  defaultName: string,
  makeId: () => string,
  now: Date,
): Promise<DeviceInfo> {
  let id = await settings.get("device-id");
  if (id === null || id === "") {
    id = makeId();
    await settings.set("device-id", id, now);
  }
  let name = await settings.get("device-name");
  if (name === null || name === "") {
    name = defaultName;
    await settings.set("device-name", name, now);
  }
  return { id, name, platform };
}

/** External ids present in `mine` and absent from `peer`. */
export function missingIds(peer: SyncInventory, mine: SyncInventory): string[] {
  const known = new Set(peer.vacancies.map((row) => row.externalId));
  return mine.vacancies
    .map((row) => row.externalId)
    .filter((externalId) => !known.has(externalId));
}

/**
 * Real vacancy rows `mine` has that `peer` lacks or holds only as a stub.
 * Stubs never travel as full rows: they would lose to a real row anyway.
 */
export function missingVacancyIds(peer: SyncInventory, mine: SyncInventory): string[] {
  const known = new Map(peer.vacancies.map((row) => [row.externalId, row]));
  return mine.vacancies
    .filter((row) => !isStubRow(row.contentHash))
    .filter((row) => {
      const other = known.get(row.externalId);
      return other === undefined || isStubRow(other.contentHash);
    })
    .map((row) => row.externalId)
    .sort();
}

/** Contact image hashes `mine` has that `peer` lacks. */
export function missingImageHashes(peer: SyncInventory, mine: SyncInventory): string[] {
  const known = new Set(peer.images);
  return mine.images.filter((hash) => !known.has(hash)).sort();
}

/**
 * OCR cache keys `mine` has that `peer` lacks, or holds in a weaker state
 * (invalid where mine is valid, or fewer attempts when both are invalid).
 */
export function missingOcrKeys(
  peer: SyncInventory,
  mine: SyncInventory,
): { imageHash: string; engine: string }[] {
  const keyOf = (row: { imageHash: string; engine: string }): string =>
    `${row.imageHash}\u0000${row.engine}`;
  const known = new Map(peer.ocr.map((row) => [keyOf(row), row]));
  return mine.ocr
    .filter((row) => {
      const other = known.get(keyOf(row));
      if (other === undefined) return true;
      if (row.valid && !other.valid) return true;
      return !row.valid && !other.valid && row.attempts > other.attempts;
    })
    .map((row) => ({ imageHash: row.imageHash, engine: row.engine }))
    .sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
}

/** The newest tombstone for `(entity, key)`, or null when the entity was never deleted. */
export function newestTombstone(
  rows: TombstoneRow[],
  entity: TombstoneEntity,
  key: string,
): TombstoneRow | null {
  let newest: TombstoneRow | null = null;
  for (const row of rows) {
    if (row.entity !== entity || row.key !== key) continue;
    if (newest === null || row.deletedAt > newest.deletedAt) newest = row;
  }
  return newest;
}

/** Builds the package that travels on the wire from whatever the repository read. */
export function assemblePackage(
  device: DeviceInfo,
  parts: PackageParts,
  now: Date,
): OwnerPackage {
  return {
    protocol: DEVICE_SYNC_PROTOCOL,
    device,
    generatedAt: now.toISOString(),
    stubs: parts.stubs,
    vacancies: parts.vacancies ?? [],
    contacts: parts.contacts ?? [],
    ocrCache: parts.ocrCache ?? [],
    state: parts.state,
    hidden: parts.hidden,
    tags: parts.tags,
    links: parts.links,
    tombstones: parts.tombstones,
  };
}

/**
 * The Russian message for a peer that runs another protocol or schema, or null
 * when the two can exchange. The older app is the one that must be updated, so
 * the message says so without guessing which side is older.
 */
export function deviceSyncProtocolMismatch(peer: SyncMetadata, mine: SyncMetadata): string | null {
  if (peer.protocol !== mine.protocol) {
    return "Обновите приложение: версии синхронизации не совпадают.";
  }
  if (peer.schemaVersion !== mine.schemaVersion) {
    return "Обновите приложение: версии базы данных не совпадают.";
  }
  return null;
}
