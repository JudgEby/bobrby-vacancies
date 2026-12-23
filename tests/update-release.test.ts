import { describe, expect, it } from "vitest";

import {
  assetNameFor,
  compareVersions,
  isSemver,
  pickUpdate,
  sha256FromDigest,
} from "../lib/update-release";

const DIGEST = `sha256:${"a".repeat(64)}`;
const ZIP_DIGEST = `sha256:${"b".repeat(64)}`;
const APK_DIGEST = `sha256:${"c".repeat(64)}`;

function release(overrides: Record<string, unknown> = {}) {
  return {
    tag_name: "v1.2.0",
    body: "  Что нового:\n- быстрее сбор\n",
    assets: [
      {
        name: "Bobrby-Vacancies-Setup-1.2.0.exe",
        browser_download_url: "https://github.com/x/y/releases/download/v1.2.0/Setup.exe",
        size: 135_000_000,
        digest: DIGEST,
      },
      {
        name: "Bobrby-Vacancies-1.2.0-win-x64.zip",
        browser_download_url: "https://github.com/x/y/releases/download/v1.2.0/portable.zip",
        size: 140_000_000,
        digest: ZIP_DIGEST,
      },
      {
        name: "Bobrby-Vacancies-1.2.0-android.apk",
        browser_download_url: "https://github.com/x/y/releases/download/v1.2.0/android.apk",
        size: 30_000_000,
        digest: APK_DIGEST,
      },
    ],
    ...overrides,
  };
}

function platformRelease(
  version: string,
  kinds: Array<"installed" | "portable" | "android">,
  overrides: Record<string, unknown> = {},
) {
  return {
    tag_name: `v${version}`,
    body: `Что нового в ${version}`,
    assets: kinds.map((kind) => {
      const name = assetNameFor(kind, version);
      return {
        name,
        browser_download_url: `https://github.com/x/y/releases/download/v${version}/${name}`,
        size: 1_000,
        digest: `sha256:${"d".repeat(64)}`,
      };
    }),
    ...overrides,
  };
}

describe("compareVersions", () => {
  it("orders by numeric parts, not by text", () => {
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0", "1.0.1")).toBe(-1);
    expect(compareVersions("1.0.1", "1.0.0")).toBe(1);
    expect(compareVersions("1.9.0", "1.10.0")).toBe(-1);
    expect(compareVersions("1.10.0", "2.0.0")).toBe(-1);
    expect(compareVersions("2.0.0", "1.99.99")).toBe(1);
  });

  it("rejects text that is not major.minor.patch", () => {
    expect(isSemver("1.2.3")).toBe(true);
    expect(isSemver("01.2.3")).toBe(false);
    expect(isSemver("1.2")).toBe(false);
    expect(isSemver("v1.2.3")).toBe(false);
    expect(isSemver("1.2.3-beta")).toBe(false);
    expect(() => compareVersions("1.2", "1.2.3")).toThrow();
  });
});

describe("asset names", () => {
  it("matches the names scripts/release.mjs uploads", () => {
    expect(assetNameFor("installed", "1.2.0")).toBe("Bobrby-Vacancies-Setup-1.2.0.exe");
    expect(assetNameFor("portable", "1.2.0")).toBe("Bobrby-Vacancies-1.2.0-win-x64.zip");
    expect(assetNameFor("android", "1.2.0")).toBe("Bobrby-Vacancies-1.2.0-android.apk");
  });
});

describe("sha256FromDigest", () => {
  it("reads the GitHub digest field and normalises the hex", () => {
    const upper = `sha256:${"AB".repeat(32)}`;
    expect(sha256FromDigest(upper)).toBe("ab".repeat(32));
    expect(sha256FromDigest(DIGEST)).toBe("a".repeat(64));
  });

  it("returns null for a missing or unusable digest", () => {
    expect(sha256FromDigest(undefined)).toBeNull();
    expect(sha256FromDigest(null)).toBeNull();
    expect(sha256FromDigest("")).toBeNull();
    expect(sha256FromDigest("a".repeat(64))).toBeNull();
    expect(sha256FromDigest(`md5:${"a".repeat(64)}`)).toBeNull();
    expect(sha256FromDigest("sha256:short")).toBeNull();
    expect(sha256FromDigest(`sha256:${"z".repeat(64)}`)).toBeNull();
  });
});

describe("pickUpdate", () => {
  it("offers the installer to an installed copy", () => {
    const result = pickUpdate("1.0.0", [release()], "installed");
    expect(result).toEqual({
      kind: "available",
      offer: {
        version: "1.2.0",
        notes: "Что нового:\n- быстрее сбор",
        asset: {
          name: "Bobrby-Vacancies-Setup-1.2.0.exe",
          url: "https://github.com/x/y/releases/download/v1.2.0/Setup.exe",
          size: 135_000_000,
          sha256: "a".repeat(64),
        },
      },
    });
  });

  it("offers the portable zip to a portable copy", () => {
    const result = pickUpdate("1.0.0", [release()], "portable");
    expect(result.kind).toBe("available");
    if (result.kind === "available") {
      expect(result.offer.asset).toEqual({
        name: "Bobrby-Vacancies-1.2.0-win-x64.zip",
        url: "https://github.com/x/y/releases/download/v1.2.0/portable.zip",
        size: 140_000_000,
        sha256: "b".repeat(64),
      });
    }
  });

  it("offers the android APK to the phone build", () => {
    const result = pickUpdate("1.0.0", [release()], "android");
    expect(result).toEqual({
      kind: "available",
      offer: {
        version: "1.2.0",
        notes: "Что нового:\n- быстрее сбор",
        asset: {
          name: "Bobrby-Vacancies-1.2.0-android.apk",
          url: "https://github.com/x/y/releases/download/v1.2.0/android.apk",
          size: 30_000_000,
          sha256: "c".repeat(64),
        },
      },
    });
  });

  it("skips a release that has no file for the android platform", () => {
    const windowsOnly = release();
    windowsOnly.assets = windowsOnly.assets.slice(0, 2);
    expect(pickUpdate("1.0.0", [windowsOnly], "android")).toEqual({
      kind: "up-to-date",
      version: "1.0.0",
    });
  });

  it("refuses an android file whose url or digest is unusable", () => {
    const noUrl = release();
    (noUrl.assets[2] as { browser_download_url?: string }).browser_download_url = "";
    expect(pickUpdate("1.0.0", [noUrl], "android")).toMatchObject({
      kind: "no-asset",
      version: "1.2.0",
      missing: "asset",
    });

    const noDigest = release();
    (noDigest.assets[2] as { digest?: string }).digest = undefined;
    expect(pickUpdate("1.0.0", [noDigest], "android")).toMatchObject({
      kind: "no-asset",
      version: "1.2.0",
      missing: "digest",
    });
  });

  it("does not offer the same or an older version", () => {
    expect(pickUpdate("1.2.0", [release()], "installed")).toEqual({
      kind: "up-to-date",
      version: "1.2.0",
    });
    expect(pickUpdate("1.3.0", [release()], "installed")).toEqual({
      kind: "up-to-date",
      version: "1.2.0",
    });
  });

  it("handles a release without notes", () => {
    const result = pickUpdate("1.0.0", [release({ body: null })], "installed");
    expect(result.kind).toBe("available");
    if (result.kind === "available") expect(result.offer.notes).toBe("");
  });

  it("refuses a release whose asset for this build is missing", () => {
    const payload = release();
    payload.assets = payload.assets.slice(0, 1);
    expect(pickUpdate("1.0.0", [payload], "portable")).toMatchObject({
      kind: "no-asset",
      version: "1.2.0",
      missing: "asset",
    });
  });

  it("matches assets by the exact versioned name", () => {
    const payload = release();
    payload.assets[0].name = "Bobrby-Vacancies-Setup-1.1.0.exe";
    expect(pickUpdate("1.0.0", [payload], "installed")).toMatchObject({
      kind: "no-asset",
      missing: "asset",
    });
  });

  it("refuses an asset whose digest is absent or malformed", () => {
    const payload = release();
    (payload.assets[0] as { digest?: string }).digest = undefined;
    expect(pickUpdate("1.0.0", [payload], "installed")).toMatchObject({
      kind: "no-asset",
      version: "1.2.0",
      missing: "digest",
    });

    const other = release();
    other.assets[0].digest = "sha256:1234";
    expect(pickUpdate("1.0.0", [other], "installed")).toMatchObject({
      kind: "no-asset",
      missing: "digest",
    });
  });

  it("ignores an asset entry with no download url", () => {
    const payload = release();
    (payload.assets[0] as { browser_download_url?: string }).browser_download_url = "";
    expect(pickUpdate("1.0.0", [payload], "installed")).toMatchObject({
      kind: "no-asset",
      missing: "asset",
    });
  });

  it("picks the highest version regardless of list order", () => {
    const list = [
      platformRelease("1.3.0", ["installed", "portable"]),
      platformRelease("1.4.0", ["installed", "portable"]),
      platformRelease("1.2.0", ["installed", "portable"]),
    ];
    expect(pickUpdate("1.0.0", list, "installed")).toMatchObject({
      kind: "available",
      offer: { version: "1.4.0", notes: "Что нового в 1.4.0" },
    });
    expect(pickUpdate("1.0.0", [...list].reverse(), "portable")).toMatchObject({
      kind: "available",
      offer: { version: "1.4.0" },
    });
  });

  it("still offers the newest own-platform release under a newer release for another platform", () => {
    const list = [
      platformRelease("1.4.1", ["installed", "portable"]),
      platformRelease("1.4.0", ["android"]),
    ];
    expect(pickUpdate("1.3.0", list, "android")).toMatchObject({
      kind: "available",
      offer: { version: "1.4.0", notes: "Что нового в 1.4.0" },
    });
    expect(pickUpdate("1.4.0", list, "android")).toEqual({
      kind: "up-to-date",
      version: "1.4.0",
    });
  });

  it("does not hide a newer Windows release under an Android-only release", () => {
    const list = [
      platformRelease("1.4.1", ["android"]),
      platformRelease("1.4.0", ["installed", "portable"]),
    ];
    expect(pickUpdate("1.3.0", list, "installed")).toMatchObject({
      kind: "available",
      offer: { version: "1.4.0" },
    });
    expect(pickUpdate("1.3.0", list, "portable")).toMatchObject({
      kind: "available",
      offer: { version: "1.4.0" },
    });
  });

  it("skips releases with no Windows file when looking for a Windows update", () => {
    expect(pickUpdate("1.3.0", [platformRelease("1.4.0", ["android"])], "installed")).toEqual({
      kind: "up-to-date",
      version: "1.3.0",
    });
  });

  it("skips drafts, prereleases, malformed entries and invalid tags", () => {
    const list = [
      platformRelease("1.5.0", ["installed"], { draft: true }),
      platformRelease("1.4.6", ["installed"], { prerelease: true }),
      platformRelease("1.4.5", ["installed"], { tag_name: "v1.4" }),
      { ...platformRelease("1.4.4", ["installed"]), tag_name: 42 },
      null,
      "x",
      { tag_name: "v1.3.5", assets: "not-an-array" },
      platformRelease("1.3.0", ["installed"]),
    ];
    expect(pickUpdate("1.0.0", list, "installed")).toMatchObject({
      kind: "available",
      offer: { version: "1.3.0" },
    });
  });

  it("reports a Windows release with only the installer as a missing portable asset", () => {
    const installerOnly = platformRelease("1.4.1", ["installed"]);
    expect(pickUpdate("1.3.0", [installerOnly], "portable")).toMatchObject({
      kind: "no-asset",
      version: "1.4.1",
      missing: "asset",
    });
    expect(pickUpdate("1.3.0", [installerOnly], "installed")).toMatchObject({
      kind: "available",
      offer: { version: "1.4.1" },
    });
  });

  it("reports a payload that is not a release list", () => {
    expect(pickUpdate("1.0.0", null, "installed")).toEqual({
      kind: "no-asset",
      version: null,
      missing: "tag",
    });
    expect(pickUpdate("1.0.0", release(), "installed")).toEqual({
      kind: "no-asset",
      version: null,
      missing: "tag",
    });
  });
});
