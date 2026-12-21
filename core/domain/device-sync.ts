import type { VacancyStatus } from "./models";

/**
 * Device-to-device sync: the pure shapes that travel between the desktop app
 * and the Android app over the home network, and the rules that decide every
 * conflict. Rows are matched by natural keys (the site's external id, an UNP,
 * a folded tag name, an image hash) because local integer ids differ between
 * devices. Every timestamp is an ISO 8601 UTC string, compared as text.
 */
export const DEVICE_SYNC_PROTOCOL = 1;

export type DevicePlatform = "desktop" | "android";

export interface DeviceInfo {
  id: string;
  name: string;
  platform: DevicePlatform;
}

/** The minimal vacancy row that travels with owner data for a card never crawled locally. */
export interface StubVacancy {
  externalId: string;
  url: string;
  title: string;
  company: string | null;
  unp: string | null;
  salaryRaw: string | null;
  city: string | null;
  publishedRaw: string;
  publishedAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface StateRow {
  externalId: string;
  status: VacancyStatus;
  note: string | null;
  updatedAt: string;
}

export interface HiddenRow {
  unp: string;
  company: string | null;
  createdAt: string;
}

export interface TagRow {
  name: string;
  nameKey: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface LinkRow {
  externalId: string;
  tagNameKey: string;
  createdAt: string;
}

export type TombstoneEntity =
  | "employer"
  | "tag"
  | "vacancy-tag"
  | "tag-alias"
  | "tag-alias-break";

export interface TagAliasPair {
  from: string;
  to: string;
}

export interface TagAliasRecord extends TagAliasPair {
  at: string;
}

/**
 * The rename pairs still in force: a break recorded at or after the rename
 * (the name was taken by a new tag) ends that pair, so a fresh tag under an
 * old name never inherits the renamed tag's deletions.
 */
export function activeTagAliases(
  aliases: TagAliasRecord[],
  breaks: TagAliasRecord[],
): TagAliasPair[] {
  return aliases
    .filter(
      (alias) =>
        !breaks.some(
          (stop) =>
            stop.from === alias.from && stop.to === alias.to && stop.at >= alias.at,
        ),
    )
    .map((alias) => ({ from: alias.from, to: alias.to }));
}

/** A rename recorded as a tombstone row: `tag-alias` with key `JSON.stringify([oldKey, newKey])`. */
export function encodeTagAlias(from: string, to: string): string {
  return JSON.stringify([from, to]);
}

export function decodeTagAlias(key: string): TagAliasPair | null {
  try {
    const parsed: unknown = JSON.parse(key);
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === "string" && typeof parsed[1] === "string") {
      return { from: parsed[0], to: parsed[1] };
    }
  } catch {
    // Not an alias row; ignore.
  }
  return null;
}

/** Every name key equivalent to `nameKey` through active renames, in both directions. */
export function tagAliasGroup(nameKey: string, pairs: TagAliasPair[]): string[] {
  const seen = new Set<string>([nameKey]);
  const queue = [nameKey];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const pair of pairs) {
      const next = pair.from === current ? pair.to : pair.to === current ? pair.from : null;
      if (next !== null && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen];
}

export interface TombstoneRow {
  entity: TombstoneEntity;
  key: string;
  deletedAt: string;
}

export interface OwnerPackage {
  protocol: number;
  device: DeviceInfo;
  generatedAt: string;
  stubs: StubVacancy[];
  state: StateRow[];
  hidden: HiddenRow[];
  tags: TagRow[];
  links: LinkRow[];
  tombstones: TombstoneRow[];
}

export interface SyncInventory {
  vacancies: { externalId: string; lastSeenAt: string }[];
  ownerUpdatedAt: string | null;
}

/** What the two sides check before exchanging anything. */
export interface SyncMetadata {
  protocol: number;
  schemaVersion: number;
}

export interface ApplySummary {
  stubs: number;
  state: number;
  hidden: number;
  tags: number;
  links: number;
  dropped: number;
}

export function isNewer(candidate: string, current: string): boolean {
  return candidate > current;
}

/** The key a row and its tombstone share: a UNP, a tag name_key, or "externalId:name_key". */
export function tombstoneKey(
  entity: TombstoneEntity,
  externalId: string,
  tagNameKey?: string,
): string {
  if (entity === "vacancy-tag") return `${externalId}:${tagNameKey ?? ""}`;
  if (entity === "tag") return tagNameKey ?? "";
  return externalId;
}

export function pickState(local: StateRow | null, remote: StateRow): StateRow {
  if (local === null) return remote;
  return isNewer(remote.updatedAt, local.updatedAt) ? remote : local;
}

export function pickHidden(
  local: HiddenRow | null,
  remote: HiddenRow,
  tombstone: TombstoneRow | null,
): HiddenRow | null {
  const picked = local === null ? remote : isNewer(remote.createdAt, local.createdAt) ? remote : local;
  if (tombstone !== null && isNewer(tombstone.deletedAt, picked.createdAt)) return null;
  return picked;
}

export function pickTag(
  local: TagRow | null,
  remote: TagRow,
  tombstone: TombstoneRow | null,
): TagRow | null {
  const picked = local === null ? remote : isNewer(remote.updatedAt, local.updatedAt) ? remote : local;
  if (tombstone !== null && isNewer(tombstone.deletedAt, picked.updatedAt)) return null;
  return picked;
}

export function pickLink(
  local: LinkRow | null,
  remote: LinkRow,
  tombstone: TombstoneRow | null,
): LinkRow | null {
  const picked = local === null ? remote : isNewer(remote.createdAt, local.createdAt) ? remote : local;
  if (tombstone !== null && isNewer(tombstone.deletedAt, picked.createdAt)) return null;
  return picked;
}
