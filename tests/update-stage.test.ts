import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UpdateCancelledError, UpdateStepError } from "../electron/update-download";
import { extractZip, validatePortableTree } from "../electron/update-stage";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-stage-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** Lays out a folder shaped like the portable zip's root. */
function fakePortable(root: string, version = "1.2.0"): void {
  mkdirSync(join(root, "resources", "app"), { recursive: true });
  writeFileSync(join(root, "Bobrby Vacancies.exe"), "exe");
  writeFileSync(join(root, "portable.marker"), "");
  writeFileSync(
    join(root, "resources", "app", "package.json"),
    JSON.stringify({ name: "bobrby-vacancies", version }),
  );
}

function zipFolder(source: string, zipPath: string): void {
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      "Compress-Archive -Path (Join-Path $env:BOBRBY_SRC '*') -DestinationPath $env:BOBRBY_ZIP -Force",
    ],
    {
      env: { ...process.env, BOBRBY_SRC: source, BOBRBY_ZIP: zipPath },
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    },
  );
  if (result.status !== 0) {
    throw new Error(`Compress-Archive failed: ${result.stderr}`);
  }
}

describe("validatePortableTree", () => {
  it("accepts an extracted tree of the expected version", () => {
    fakePortable(dir, "1.2.0");
    expect(() => validatePortableTree(dir, "1.2.0")).not.toThrow();
  });

  it("rejects a tree with a different version in package.json", () => {
    fakePortable(dir, "1.1.0");
    const error = (() => {
      try {
        validatePortableTree(dir, "1.2.0");
        return null;
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(UpdateStepError);
    expect((error as UpdateStepError).code).toBe("extract");
    expect((error as Error).message).toMatch(/version/);
  });

  it("rejects a tree missing the exe, the marker or the manifest", () => {
    fakePortable(dir);
    rmSync(join(dir, "portable.marker"));
    expect(() => validatePortableTree(dir, "1.2.0")).toThrow(UpdateStepError);

    const noExe = join(dir, "no-exe");
    fakePortable(noExe);
    rmSync(join(noExe, "Bobrby Vacancies.exe"));
    expect(() => validatePortableTree(noExe, "1.2.0")).toThrow(/exe/i);

    const badJson = join(dir, "bad-json");
    fakePortable(badJson);
    writeFileSync(join(badJson, "resources", "app", "package.json"), "{not json");
    expect(() => validatePortableTree(badJson, "1.2.0")).toThrow(UpdateStepError);
  });
});

describe("extractZip", () => {
  it("unpacks a portable archive into the destination", async () => {
    const source = join(dir, "source");
    fakePortable(source, "1.2.0");
    const zip = join(dir, "portable.zip");
    zipFolder(source, zip);
    const destination = join(dir, "unpacked");

    await extractZip(zip, destination);

    expect(existsSync(join(destination, "Bobrby Vacancies.exe"))).toBe(true);
    expect(
      JSON.parse(readFileSync(join(destination, "resources", "app", "package.json"), "utf8")).version,
    ).toBe("1.2.0");
    expect(() => validatePortableTree(destination, "1.2.0")).not.toThrow();
  });

  it("fails with code extract when the archive is not a zip", async () => {
    const broken = join(dir, "broken.zip");
    writeFileSync(broken, "this is not a zip");
    const error = await extractZip(broken, join(dir, "out")).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UpdateStepError);
    expect((error as UpdateStepError).code).toBe("extract");
  });

  it("stops when the caller aborts unpacking", async () => {
    const source = join(dir, "source-abort");
    fakePortable(source, "1.2.0");
    const zip = join(dir, "portable-abort.zip");
    zipFolder(source, zip);
    const controller = new AbortController();
    const promise = extractZip(zip, join(dir, "out-abort"), controller.signal);
    controller.abort();
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UpdateCancelledError);
  });

  it("gives up on unpacking that takes too long", async () => {
    const source = join(dir, "source-slow");
    fakePortable(source, "1.2.0");
    const zip = join(dir, "portable-slow.zip");
    zipFolder(source, zip);
    const error = await extractZip(zip, join(dir, "out-slow"), undefined, 1).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(UpdateStepError);
    expect((error as UpdateStepError).code).toBe("extract");
    expect((error as Error).message).toMatch(/timed out/i);
  });
});
