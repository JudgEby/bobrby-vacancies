import { describe, expect, it } from "vitest";

import {
  ANDROID_SIGNING_VARS,
  PLATFORMS,
  checkNextVersion,
  missingAndroidSigning,
  missingSigningFor,
  parsePlatforms,
  parseVersion,
  platformsArg,
  preflightErrors,
  releaseSteps,
  run,
} from "../scripts/release.mjs";

describe("parseVersion", () => {
  it("parses a major.minor.patch string", () => {
    expect(parseVersion("0.2.3")).toEqual({ major: 0, minor: 2, patch: 3 });
  });

  it("rejects non-versions", () => {
    expect(parseVersion("0.2")).toBeNull();
    expect(parseVersion("0.2.3-beta")).toBeNull();
    expect(parseVersion("release")).toBeNull();
    expect(parseVersion("01.2.3")).toBeNull();
  });
});

describe("checkNextVersion", () => {
  it("accepts a higher version, including a major bump", () => {
    expect(checkNextVersion("0.1.0", "0.2.0")).toBe("bump");
    expect(checkNextVersion("0.1.0", "0.1.1")).toBe("bump");
    expect(checkNextVersion("0.1.0", "1.0.0")).toBe("bump");
  });

  it("accepts the same version as the first release", () => {
    expect(checkNextVersion("0.1.0", "0.1.0")).toBe("same");
  });

  it("rejects a lower or invalid version", () => {
    expect(() => checkNextVersion("0.2.0", "0.1.9")).toThrow(/lower/);
    expect(() => checkNextVersion("1.2.3", "0.2.3")).toThrow(/lower/);
    expect(() => checkNextVersion("0.1.0", "garbage")).toThrow(/major\.minor\.patch/);
  });
});

describe("preflightErrors", () => {
  const ok = {
    branch: "develop",
    dirty: [],
    mainIsAncestor: true,
    originMainIsAncestor: true,
    mainCheckedOutElsewhere: false,
    tagConflict: false,
  };

  it("passes a clean develop whose main is an ancestor", () => {
    expect(preflightErrors(ok)).toEqual([]);
  });

  it("names every problem before any change", () => {
    const errors = preflightErrors({
      ...ok,
      branch: "main",
      dirty: [" M package.json"],
      mainIsAncestor: false,
      originMainIsAncestor: false,
      mainCheckedOutElsewhere: true,
      tagConflict: true,
    });
    expect(errors).toHaveLength(6);
    expect(errors[0]).toMatch(/develop/);
    expect(errors[1]).toMatch(/clean/);
    expect(errors[2]).toMatch(/main/);
    expect(errors[3]).toMatch(/origin\/main/);
    expect(errors[4]).toMatch(/worktree/);
    expect(errors[5]).toMatch(/tag/);
  });
});

describe("run", () => {
  it("starts npm on this platform", () => {
    expect(run("npm", ["--version"], process.cwd(), false)).toBe(true);
  });

  it("starts git on this platform", () => {
    expect(run("git", ["--version"], process.cwd(), false)).toBe(true);
  });
});

describe("releaseSteps", () => {
  const notes = "/tmp/notes.md";
  const root = "/repo";
  const exe = "/repo/build/desktop/release/Bobrby-Vacancies-Setup-0.2.0.exe";
  const zip = "/repo/build/desktop/release/Bobrby-Vacancies-0.2.0-win-x64.zip";
  const apk = "/repo/build/desktop/release/Bobrby-Vacancies-0.2.0-android.apk";

  it("lists the ordered steps for a bumped version", () => {
    const steps = releaseSteps({ version: "0.2.0", kind: "bump", notesPath: notes, root });
    expect(steps.map((step) => step.name)).toEqual([
      "test",
      "typecheck",
      "bump",
      "rewind-main",
      "tag",
      "build",
      "android-sync",
      "android-release",
      "collect-apk",
      "push-tag",
      "gh-release",
    ]);

    expect(steps.find((step) => step.name === "test")).toMatchObject({
      command: "npm",
      args: ["test"],
    });
    expect(steps.find((step) => step.name === "typecheck")).toMatchObject({
      command: "npm",
      args: ["run", "typecheck"],
    });
    expect(steps.find((step) => step.name === "bump")).toMatchObject({
      command: "git",
      args: ["commit", "-am", "chore: release 0.2.0"],
    });
    expect(steps.find((step) => step.name === "rewind-main")).toMatchObject({
      command: "git",
      args: ["branch", "-f", "main", "HEAD"],
    });
    expect(steps.find((step) => step.name === "tag")).toMatchObject({
      command: "git",
      args: ["tag", "v0.2.0"],
    });
    expect(steps.find((step) => step.name === "build")).toMatchObject({
      command: "npm",
      args: ["run", "desktop:build"],
    });
    expect(steps.find((step) => step.name === "android-sync")).toMatchObject({
      command: "npm",
      args: ["run", "android:sync"],
    });
    expect(steps.find((step) => step.name === "android-release")).toMatchObject({
      command: "npm",
      args: ["run", "android:release"],
    });
    expect(steps.find((step) => step.name === "collect-apk")).toMatchObject({
      command: "node",
      args: ["scripts/android/collect-apk.mjs", "0.2.0"],
    });
    expect(steps.find((step) => step.name === "push-tag")).toMatchObject({
      command: "git",
      args: ["push", "origin", "v0.2.0"],
    });
    expect(steps.find((step) => step.name === "gh-release")).toMatchObject({
      command: "gh",
      args: [
        "release",
        "create",
        "v0.2.0",
        "--title",
        "Bobrby Vacancies 0.2.0",
        "--notes-file",
        notes,
        exe,
        zip,
        apk,
      ],
    });
  });

  it("omits the version commit when the version is unchanged", () => {
    const steps = releaseSteps({ version: "0.1.0", kind: "same", notesPath: notes, root });
    expect(steps.map((step) => step.name)).not.toContain("bump");
    expect(steps.map((step) => step.name)).toContain("android-release");
  });

  it("builds only Windows files for a Windows-only release", () => {
    const steps = releaseSteps({
      version: "0.2.0",
      kind: "bump",
      notesPath: notes,
      root,
      platforms: ["windows"],
    });
    const names = steps.map((step) => step.name);
    expect(names).toContain("build");
    expect(names).not.toContain("android-sync");
    expect(names).not.toContain("android-release");
    expect(names).not.toContain("collect-apk");
    expect(steps.find((step) => step.name === "gh-release")).toMatchObject({
      command: "gh",
      args: [
        "release",
        "create",
        "v0.2.0",
        "--title",
        "Bobrby Vacancies 0.2.0",
        "--notes-file",
        notes,
        exe,
        zip,
      ],
    });
  });

  it("builds only the APK for an Android-only release", () => {
    const steps = releaseSteps({
      version: "0.2.0",
      kind: "bump",
      notesPath: notes,
      root,
      platforms: ["android"],
    });
    const names = steps.map((step) => step.name);
    expect(names).not.toContain("build");
    expect(names).toEqual(expect.arrayContaining(["android-sync", "android-release", "collect-apk"]));
    expect(steps.find((step) => step.name === "gh-release")).toMatchObject({
      command: "gh",
      args: [
        "release",
        "create",
        "v0.2.0",
        "--title",
        "Bobrby Vacancies 0.2.0",
        "--notes-file",
        notes,
        apk,
      ],
    });
  });
});

describe("parsePlatforms", () => {
  it("defaults to both platforms", () => {
    expect(PLATFORMS).toEqual(["windows", "android"]);
    expect(parsePlatforms(undefined)).toEqual(["windows", "android"]);
  });

  it("accepts one or both platforms without repeats", () => {
    expect(parsePlatforms("windows")).toEqual(["windows"]);
    expect(parsePlatforms("android")).toEqual(["android"]);
    expect(parsePlatforms("android,windows")).toEqual(["windows", "android"]);
    expect(parsePlatforms("windows, windows")).toEqual(["windows"]);
  });

  it("rejects empty or unknown platforms", () => {
    expect(() => parsePlatforms("")).toThrow(/platform/);
    expect(() => parsePlatforms("windows,")).toThrow(/platform/);
    expect(() => parsePlatforms(" ")).toThrow(/platform/);
    expect(() => parsePlatforms("linux")).toThrow(/platform/);
  });
});

describe("platformsArg", () => {
  it("reads the separate --platforms value", () => {
    expect(platformsArg(["1.4.2", "--notes", "n.md"])).toBeUndefined();
    expect(platformsArg(["1.4.2", "--notes", "n.md", "--platforms", "windows"])).toBe("windows");
  });

  it("refuses the --platforms= form and a missing value instead of defaulting to both", () => {
    expect(() => platformsArg(["1.4.2", "--platforms=windows"])).toThrow(/separate/);
    expect(() => platformsArg(["1.4.2", "--platforms"])).toThrow(/value/);
    expect(() => platformsArg(["1.4.2", "--platforms", "--notes", "n.md"])).toThrow(/value/);
  });
});

describe("missingSigningFor", () => {
  it("asks for Android signing only when Android is in the release", () => {
    expect(missingSigningFor(["windows"], {})).toEqual([]);
    expect(missingSigningFor(["android"], {})).toEqual(ANDROID_SIGNING_VARS);
    expect(missingSigningFor(["windows", "android"], {})).toEqual(ANDROID_SIGNING_VARS);
  });
});

describe("missingAndroidSigning", () => {
  const complete = {
    BOBRBY_ANDROID_KEYSTORE: "C:/keys/release.jks",
    BOBRBY_ANDROID_KEYSTORE_PASSWORD: "pw",
    BOBRBY_ANDROID_KEY_ALIAS: "alias",
    BOBRBY_ANDROID_KEY_PASSWORD: "pw2",
  };

  it("names only the unset or blank signing variables", () => {
    expect(ANDROID_SIGNING_VARS).toEqual([
      "BOBRBY_ANDROID_KEYSTORE",
      "BOBRBY_ANDROID_KEYSTORE_PASSWORD",
      "BOBRBY_ANDROID_KEY_ALIAS",
      "BOBRBY_ANDROID_KEY_PASSWORD",
    ]);
    expect(missingAndroidSigning(complete)).toEqual([]);
    expect(
      missingAndroidSigning({ ...complete, BOBRBY_ANDROID_KEYSTORE: "  ", BOBRBY_ANDROID_KEY_ALIAS: undefined }),
    ).toEqual(["BOBRBY_ANDROID_KEYSTORE", "BOBRBY_ANDROID_KEY_ALIAS"]);
    expect(missingAndroidSigning({})).toEqual(ANDROID_SIGNING_VARS);
  });
});
