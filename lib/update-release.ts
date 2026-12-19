import type { UpdateFlavor } from "./update-types";

/**
 * Pure rules for reading a GitHub release and deciding whether it is an update
 * for this copy of the program. Kept free of network, filesystem and Electron
 * code so the decision is tested directly.
 *
 * The release is published by `scripts/release.mjs` with the installer
 * `Bobrby-Vacancies-Setup-<version>.exe`, the portable archive
 * `Bobrby-Vacancies-<version>-win-x64.zip` and the Android APK
 * `Bobrby-Vacancies-<version>-android.apk`. GitHub reports each asset's SHA-256
 * in its `digest` field (`sha256:<64 hex>`); an asset without one is never
 * installed.
 */
export const RELEASES_LATEST_URL =
  "https://api.github.com/repos/JudgEby/bobrby-vacancies/releases/latest";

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

export type ReleaseCheck =
  | { kind: "available"; offer: UpdateOffer }
  | { kind: "up-to-date"; version: string }
  | { kind: "no-asset"; version: string | null; missing: "tag" | "asset" | "digest" };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

/**
 * Decides what a GitHub "latest release" payload means for this copy. Never
 * throws on malformed remote data: a release that cannot be verified is
 * reported as `no-asset`, never as an update.
 */
export function pickUpdate(
  currentVersion: string,
  payload: unknown,
  flavor: UpdateFlavor,
): ReleaseCheck {
  const release = asRecord(payload);
  const tag = release?.tag_name;
  if (typeof tag !== "string" || !tag.startsWith("v")) {
    return { kind: "no-asset", version: null, missing: "tag" };
  }
  const version = tag.slice(1);
  if (!isSemver(version)) {
    return { kind: "no-asset", version: null, missing: "tag" };
  }
  if (compareVersions(version, currentVersion) <= 0) {
    return { kind: "up-to-date", version };
  }

  const wanted = assetNameFor(flavor, version);
  const assets = Array.isArray(release?.assets) ? release.assets : [];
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
  const notes = typeof release?.body === "string" ? release.body.trim() : "";

  return {
    kind: "available",
    offer: {
      version,
      notes,
      asset: { name: wanted, url, size, sha256 },
    },
  };
}
