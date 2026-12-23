import type { UpdateFlavor } from "./update-types";

/**
 * Pure rules for reading GitHub's release list and deciding whether one is an
 * update for this copy of the program. Kept free of network, filesystem and
 * Electron code so the decision is tested directly.
 *
 * `scripts/release.mjs` publishes a release for the platforms it touches:
 * Windows files (`Bobrby-Vacancies-Setup-<version>.exe` and
 * `Bobrby-Vacancies-<version>-win-x64.zip`) and the Android APK
 * (`Bobrby-Vacancies-<version>-android.apk`). A release counts for a platform
 * when it carries at least one of that platform's files, so a Windows-only
 * release is skipped by the phone and an Android-only release by the desktop.
 * The newest release for this platform above the running version is chosen by
 * version number. GitHub reports each asset's SHA-256 in its `digest` field
 * (`sha256:<64 hex>`); an asset without one is never installed.
 */
export const RELEASES_URL =
  "https://api.github.com/repos/JudgEby/bobrby-vacancies/releases?per_page=100";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA256_DIGEST = /^sha256:([0-9a-fA-F]{64})$/;

export function isSemver(text: string): boolean {
  return SEMVER.test(text);
}

/** Negative when `a` is older, 0 when equal, positive when `a` is newer. */
export function compareVersions(a: string, b: string): number {
  const left = SEMVER.exec(a);
  const right = SEMVER.exec(b);
  if (left === null || right === null) {
    throw new Error(`not a major.minor.patch version: ${left === null ? a : b}`);
  }
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function assetNameFor(flavor: UpdateFlavor, version: string): string {
  if (flavor === "installed") return `Bobrby-Vacancies-Setup-${version}.exe`;
  if (flavor === "android") return `Bobrby-Vacancies-${version}-android.apk`;
  return `Bobrby-Vacancies-${version}-win-x64.zip`;
}

/** The lowercase hex SHA-256 from a GitHub `digest` value, or null when unusable. */
export function sha256FromDigest(digest: unknown): string | null {
  if (typeof digest !== "string") return null;
  const match = SHA256_DIGEST.exec(digest);
  return match === null ? null : match[1].toLowerCase();
}

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
  sha256: string;
}

export interface UpdateOffer {
  version: string;
  notes: string;
  asset: ReleaseAsset;
}

/**
 * Result of reading the release list. An `up-to-date` result's `version` is
 * the newest release found for this platform, or the running version when the
 * list has none; callers use it only for diagnostics.
 */
export type ReleaseCheck =
  | { kind: "available"; offer: UpdateOffer }
  | { kind: "up-to-date"; version: string }
  | { kind: "no-asset"; version: string | null; missing: "tag" | "asset" | "digest" };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function assetNames(assets: unknown): string[] {
  if (!Array.isArray(assets)) return [];
  const names: string[] = [];
  for (const item of assets) {
    const asset = asRecord(item);
    if (asset !== null && typeof asset.name === "string") names.push(asset.name);
  }
  return names;
}

interface ParsedRelease {
  version: string;
  entry: Record<string, unknown>;
}

/** One usable entry of the release list, or null for drafts, prereleases and broken entries. */
function parseRelease(value: unknown): ParsedRelease | null {
  const entry = asRecord(value);
  if (entry === null) return null;
  if (entry.draft === true || entry.prerelease === true) return null;
  const tag = entry.tag_name;
  if (typeof tag !== "string" || !tag.startsWith("v")) return null;
  const version = tag.slice(1);
  if (!isSemver(version)) return null;
  return { version, entry };
}

/** Whether a release carries at least one file of the running platform. */
function hasPlatformFile(assets: unknown, version: string, flavor: UpdateFlavor): boolean {
  const names = assetNames(assets);
  if (flavor === "android") return names.includes(assetNameFor("android", version));
  return (
    names.includes(assetNameFor("installed", version)) ||
    names.includes(assetNameFor("portable", version))
  );
}

/**
 * Decides what GitHub's release list means for this copy. Never throws on
 * malformed remote data: a payload that is not a list is reported as
 * `no-asset`, broken or draft entries are skipped, and a chosen release that
 * lacks the exact file or digest is `no-asset`, never an update.
 */
export function pickUpdate(
  currentVersion: string,
  payload: unknown,
  flavor: UpdateFlavor,
): ReleaseCheck {
  if (!Array.isArray(payload)) {
    return { kind: "no-asset", version: null, missing: "tag" };
  }
  let newestPlatform: string | null = null;
  let candidate: ParsedRelease | null = null;
  for (const raw of payload) {
    const release = parseRelease(raw);
    if (release === null) continue;
    if (!hasPlatformFile(release.entry.assets, release.version, flavor)) continue;
    if (newestPlatform === null || compareVersions(release.version, newestPlatform) > 0) {
      newestPlatform = release.version;
    }
    if (compareVersions(release.version, currentVersion) <= 0) continue;
    if (candidate === null || compareVersions(release.version, candidate.version) > 0) {
      candidate = release;
    }
  }
  if (candidate === null) {
    return { kind: "up-to-date", version: newestPlatform ?? currentVersion };
  }

  const version = candidate.version;
  const wanted = assetNameFor(flavor, version);
  const assets = Array.isArray(candidate.entry.assets) ? candidate.entry.assets : [];
  const entry = assets.map(asRecord).find((asset) => asset?.name === wanted);
  const url = entry?.browser_download_url;
  if (entry === null || entry === undefined || typeof url !== "string" || !/^https?:\/\//.test(url)) {
    return { kind: "no-asset", version, missing: "asset" };
  }
  const sha256 = sha256FromDigest(entry.digest);
  if (sha256 === null) {
    return { kind: "no-asset", version, missing: "digest" };
  }
  const size =
    typeof entry.size === "number" && Number.isFinite(entry.size) && entry.size > 0
      ? entry.size
      : 0;
  const notes = typeof candidate.entry.body === "string" ? candidate.entry.body.trim() : "";

  return {
    kind: "available",
    offer: {
      version,
      notes,
      asset: { name: wanted, url, size, sha256 },
    },
  };
}
