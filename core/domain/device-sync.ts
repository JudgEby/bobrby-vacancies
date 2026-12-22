import type { VacancyStatus } from "./models";
import type { ContactKind } from "./ocr-validate";

/**
 * Device-to-device sync: the pure shapes that travel between the desktop app
 * and the Android app over the home network, and the rules that decide every
 * conflict. Rows are matched by natural keys (the site's external id, an UNP,
 * a folded tag name, an image hash) because local integer ids differ between
 * devices. Every timestamp is an ISO 8601 UTC string, compared as text.
 */
export const DEVICE_SYNC_PROTOCOL = 3;

/** The content hash marker of a vacancy row that exists only to carry owner data. */
export const STUB_HASH = "stub";

/** The most contact images one request may carry in either direction. */
export const IMAGE_BATCH_LIMIT = 100;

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

/** A full vacancy row of the catalogue, matched by `externalId`. */
export interface VacancyRow {
  externalId: string;
  url: string;
  title: string;
  descriptionHtml: string;
  descriptionText: string;
  salaryRaw: string | null;
  contactName: string | null;
  company: string | null;
  companyUrl: string | null;
  unp: string | null;
  city: string | null;
  publishedRaw: string;
  publishedAt: string;
  isVip: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  removedAt: string | null;
  contentHash: string;
}

/** One contact slot of a vacancy, matched by `(externalId, kind, imageHash)`. */
export interface ContactRow {
  externalId: string;
  kind: ContactKind;
  position: number;
  operator: string | null;
  imageHash: string;
  value: string | null;
  valueRaw: string | null;
  valid: boolean;
}

/** One OCR cache entry, matched by `(imageHash, engine)`. */
export interface OcrCacheRow {
  imageHash: string;
  engine: string;
  kind: ContactKind;
  text: string;
  valid: boolean;
  attempts: number;
  createdAt: string;
}

/** One contact image on the wire: its hash and base64 PNG bytes. */
export interface ContactImageRow {
  hash: string;
  bytesBase64: string;
}

/** What the catalogue inventory says about one vacancy. */
export interface VacancyInventoryRow {
  externalId: string;
  lastSeenAt: string;
  contentHash: string;
  removedAt: string | null;
}

/** What the catalogue inventory says about one OCR cache entry. */
export interface OcrInventoryRow {
  imageHash: string;
  engine: string;
  valid: boolean;
  attempts: number;
}

/**
 * Stages of one sync, in the order they happen. `upload` moves the phone's
 * pictures to the computer (phone → PC), `download` moves the computer's
 * pictures to the phone (PC → phone).
 */
export type SyncStage = "inventory" | "exchange" | "upload" | "apply" | "download";

/** Progress of one running sync, reported on both screens. */
export interface SyncProgress {
  stage: SyncStage;
  done: number;
  total: number;
}

/** What the desktop receiver is doing right now, as `GET /status` reports it. */
export type SyncPhase =
  | "idle"
  | "receiving"
  | "building"
  | "images-in"
  | "images-out"
  | "awaiting-confirm"
  | "waiting-phone"
  | "done"
  | "error";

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
  vacancies: VacancyRow[];
  contacts: ContactRow[];
  ocrCache: OcrCacheRow[];
  state: StateRow[];
  hidden: HiddenRow[];
  tags: TagRow[];
  links: LinkRow[];
  tombstones: TombstoneRow[];
}

export interface SyncInventory {
  vacancies: VacancyInventoryRow[];
  images: string[];
  ocr: OcrInventoryRow[];
  ownerUpdatedAt: string | null;
}

/** What the two sides check before exchanging anything. */
export interface SyncMetadata {
  protocol: number;
  schemaVersion: number;
}

export interface ApplySummary {
  stubs: number;
  vacancies: number;
  contacts: number;
  images: number;
  ocr: number;
  state: number;
  hidden: number;
  tags: number;
  links: number;
  dropped: number;
}

/** A summary with every counter at zero. */
export function emptySummary(): ApplySummary {
  return {
    stubs: 0,
    vacancies: 0,
    contacts: 0,
    images: 0,
    ocr: 0,
    state: 0,
    hidden: 0,
    tags: 0,
    links: 0,
    dropped: 0,
  };
}

/**
 * The final report of one sync, identical on both screens. `toPhone` is what
 * the phone applied from the computer, `toDesktop` is what the computer
 * applied from the phone.
 */
export interface SyncReport {
  completedAt: string;
  durationMs: number;
  toPhone: ApplySummary | null;
  toDesktop: ApplySummary | null;
  warning: string | null;
  error: string | null;
  lost: boolean;
}

/** The phone's closing message: what it applied, or why the sync failed. */
export interface SyncReceipt {
  ok: boolean;
  summary: ApplySummary;
  error: string | null;
  durationMs: number;
}

/** The answer of `GET /status`: what the computer is doing during a sync. */
export interface DeviceSyncStatus {
  protocol: number;
  schemaVersion: number;
  serverTime: string;
  phase: SyncPhase;
  progress: SyncProgress | null;
  peerProgress: SyncProgress | null;
}

export function isNewer(candidate: string, current: string): boolean {
  return candidate > current;
}

export function isStubRow(contentHash: string): boolean {
  return contentHash === STUB_HASH;
}

/**
 * The vacancy row a merge keeps. A stub always loses to a real row; otherwise
 * the newer `lastSeenAt` wins the mutable fields, `firstSeenAt` is the earliest
 * of the two, and a vacancy seen again after the local removal is live again.
 */
export function pickVacancy(local: VacancyRow | null, remote: VacancyRow): VacancyRow {
  if (local === null) return remote;
  const localStub = isStubRow(local.contentHash);
  const remoteStub = isStubRow(remote.contentHash);
  if (remoteStub && !localStub) return local;
  if (localStub && !remoteStub) return remote;
  if (!isNewer(remote.lastSeenAt, local.lastSeenAt)) return local;
  const firstSeenAt =
    remote.firstSeenAt < local.firstSeenAt ? remote.firstSeenAt : local.firstSeenAt;
  return { ...remote, firstSeenAt };
}

/** The contact row a merge keeps: a non-null value first, then `valid`, else local. */
export function pickContact(local: ContactRow | null, remote: ContactRow): ContactRow {
  if (local === null) return remote;
  if (local.value === null && remote.value !== null) return remote;
  if (remote.value === null) return local;
  if (remote.valid && !local.valid) return remote;
  return local;
}

/** The OCR row a merge keeps: a valid reading first, then the higher attempt count. */
export function pickOcrCache(local: OcrCacheRow | null, remote: OcrCacheRow): OcrCacheRow {
  if (local === null) return remote;
  if (remote.valid && !local.valid) return remote;
  if (local.valid && !remote.valid) return local;
  if (!local.valid && !remote.valid && remote.attempts > local.attempts) return remote;
  return local;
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
