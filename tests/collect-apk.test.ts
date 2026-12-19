import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  apkArtifactPath,
  apkSourcePath,
  collectReleaseApk,
} from "../scripts/android/collect-apk.mjs";

let dir: string | null = null;

function tempRoot(): string {
  dir = mkdtempSync(join(tmpdir(), "bobrby-collect-apk-"));
  return dir;
}

afterEach(() => {
  if (dir !== null) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe("collectReleaseApk", () => {
  it("copies the signed release APK to the versioned release artifact", () => {
    const root = tempRoot();
    const source = apkSourcePath(root);
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, "signed apk bytes");

    const artifact = collectReleaseApk(root, "1.2.0");

    expect(artifact).toBe(apkArtifactPath(root, "1.2.0"));
    expect(artifact).toContain("Bobrby-Vacancies-1.2.0-android.apk");
    expect(existsSync(artifact)).toBe(true);
    expect(readFileSync(artifact, "utf8")).toBe("signed apk bytes");
    expect(readFileSync(source, "utf8")).toBe("signed apk bytes");
  });

  it("refuses a missing or empty release APK", () => {
    const root = tempRoot();
    expect(() => collectReleaseApk(root, "1.2.0")).toThrow(/not found/);

    const source = apkSourcePath(root);
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, "");
    expect(() => collectReleaseApk(root, "1.2.0")).toThrow(/empty/);
  });
});
