import {
  DEVICE_SYNC_PROTOCOL,
  type DeviceInfo,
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
} from "../domain/device-sync";

import type { DevicePlatform } from "../domain/device-sync";
import type { SettingsRepository } from "../ports/repositories";

export interface PackageParts {
  stubs: StubVacancy[];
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
