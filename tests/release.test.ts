import { describe, expect, it } from "vitest";

import {
  checkNextVersion,
  parseVersion,
  preflightErrors,
  releaseSteps,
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
  it("accepts a higher 0.X.Y version", () => {
    expect(checkNextVersion("0.1.0", "0.2.0")).toBe("bump");
    expect(checkNextVersion("0.1.0", "0.1.1")).toBe("bump");
  });

  it("accepts the same version as the first release", () => {
    expect(checkNextVersion("0.1.0", "0.1.0")).toBe("same");
  });

  it("rejects a lower or invalid version", () => {
    expect(() => checkNextVersion("0.2.0", "0.1.9")).toThrow(/lower/);
    expect(() => checkNextVersion("0.1.0", "1.0.0")).toThrow(/0\.X\.Y/);
    expect(() => checkNextVersion("0.1.0", "garbage")).toThrow(/major\.minor\.patch/);
  });
});

describe("preflightErrors", () => {
  it("passes a clean develop whose main is an ancestor", () => {
    expect(preflightErrors({ branch: "develop", dirty: [], mainIsAncestor: true })).toEqual([]);
  });

  it("names every problem before any change", () => {
    const errors = preflightErrors({ branch: "main", dirty: [" M package.json"], mainIsAncestor: false });
    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatch(/develop/);
    expect(errors[1]).toMatch(/clean/);
    expect(errors[2]).toMatch(/main/);
  });
});

describe("releaseSteps", () => {
  const notes = "/tmp/notes.md";
  const root = "/repo";
  const exe = "/repo/build/desktop/release/Bobrby-Vacancies-Setup-0.2.0.exe";
  const zip = "/repo/build/desktop/release/Bobrby-Vacancies-0.2.0-win-x64.zip";

  it("lists the ordered steps for a bumped version", () => {
    const steps = releaseSteps({ version: "0.2.0", kind: "bump", notesPath: notes, root });
    expect(steps.map((step) => step.name)).toEqual([
      "test",
      "typecheck",
      "bump",
      "rewind-main",
      "tag",
      "build",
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

  it("omits the version commit when the version is unchanged", () => {
    const steps = releaseSteps({ version: "0.1.0", kind: "same", notesPath: notes, root });
    expect(steps.map((step) => step.name)).not.toContain("bump");
  });
});
