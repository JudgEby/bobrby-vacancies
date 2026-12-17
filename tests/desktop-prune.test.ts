import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { missingRequired, pruneDeps } from "../scripts/desktop/prune.mjs";

function touch(root: string, ...files: string[]): void {
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "x");
  }
}

const TESSERACT_CORE = [
  "package.json",
  "index.js",
  "LICENSE",
  "README.md",
  "tesseract-core-lstm.js",
  "tesseract-core-lstm.wasm",
  "tesseract-core-simd-lstm.js",
  "tesseract-core-simd-lstm.wasm",
  "tesseract-core-relaxedsimd-lstm.js",
  "tesseract-core-relaxedsimd-lstm.wasm",
  "tesseract-core.js",
  "tesseract-core.wasm",
  "tesseract-core-simd.js",
  "tesseract-core-simd.wasm",
  "tesseract-core-relaxedsimd.js",
  "tesseract-core-relaxedsimd.wasm",
  "tesseract-core.wasm.js",
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-simd-lstm.wasm.js",
  "tesseract-core-relaxedsimd-lstm.wasm.js",
];

function buildSyncTree(dir: string): void {
  touch(
    dir,
    "@tesseract.js-data/eng/4.0.0/eng.traineddata.gz",
    "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
    "@img/sharp-wasm32/package.json",
    "@img/sharp-win32-x64/package.json",
    "@img/sharp-win32-x64/lib/sharp-win32-x64-0.35.6.node",
    "@img/sharp-win32-x64/lib/libvips-42.dll",
    "@img/sharp-win32-x64/lib/libvips-cpp-8.18.8.dll",
    "sharp/package.json",
    "better-sqlite3/package.json",
    "better-sqlite3/LICENSE",
    "better-sqlite3/lib/index.js",
    "better-sqlite3/binding.gyp",
    "better-sqlite3/deps/sqlite3/sqlite3.c",
    "better-sqlite3/src/better_sqlite3.cpp",
    "better-sqlite3/prebuilds/win32-x64.node",
    "better-sqlite3/prebuilds/darwin-arm64.node",
    "better-sqlite3/prebuilds/linux-x64.node",
    ...TESSERACT_CORE.map((file) => `tesseract.js-core/${file}`),
  );
}

function buildNextTree(dir: string): void {
  touch(
    dir,
    "sharp/package.json",
    "@img/sharp-wasm32/package.json",
    "@img/sharp-win32-x64/package.json",
    "better-sqlite3/package.json",
    "better-sqlite3/lib/index.js",
    "better-sqlite3/prebuilds/win32-x64.node",
    "better-sqlite3/prebuilds/linux-x64.node",
  );
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-prune-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("pruneDeps", () => {
  it("removes the unused model, the wasm sharp build and the SQLite sources", () => {
    buildSyncTree(dir);

    const removed = pruneDeps(dir, { platform: "win32", arch: "x64" });

    expect(existsSync(join(dir, "@tesseract.js-data/eng/4.0.0"))).toBe(false);
    expect(existsSync(join(dir, "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"))).toBe(true);
    expect(existsSync(join(dir, "@img/sharp-wasm32"))).toBe(false);
    expect(existsSync(join(dir, "@img/sharp-win32-x64/package.json"))).toBe(true);
    expect(existsSync(join(dir, "better-sqlite3/deps"))).toBe(false);
    expect(existsSync(join(dir, "better-sqlite3/src"))).toBe(false);
    expect(existsSync(join(dir, "better-sqlite3/binding.gyp"))).toBe(false);
    expect(existsSync(join(dir, "better-sqlite3/lib/index.js"))).toBe(true);
    expect(existsSync(join(dir, "better-sqlite3/LICENSE"))).toBe(true);
    expect(existsSync(join(dir, "better-sqlite3/package.json"))).toBe(true);
    expect(removed).toContain("@tesseract.js-data/eng/4.0.0");
    expect(removed).toContain("@img/sharp-wasm32");
    expect(removed).toContain("better-sqlite3/binding.gyp");
    expect(removed).toEqual([...removed].sort());
  });

  it("keeps only the requested platform prebuild", () => {
    buildSyncTree(dir);
    pruneDeps(dir, { platform: "win32", arch: "x64" });

    expect(existsSync(join(dir, "better-sqlite3/prebuilds/win32-x64.node"))).toBe(true);
    expect(existsSync(join(dir, "better-sqlite3/prebuilds/darwin-arm64.node"))).toBe(false);
    expect(existsSync(join(dir, "better-sqlite3/prebuilds/linux-x64.node"))).toBe(false);

    const macDir = mkdtempSync(join(tmpdir(), "bobrby-prune-mac-"));
    try {
      buildSyncTree(macDir);
      pruneDeps(macDir, { platform: "darwin", arch: "arm64" });

      expect(existsSync(join(macDir, "better-sqlite3/prebuilds/darwin-arm64.node"))).toBe(true);
      expect(existsSync(join(macDir, "better-sqlite3/prebuilds/win32-x64.node"))).toBe(false);
    } finally {
      rmSync(macDir, { recursive: true, force: true });
    }
  });

  it("keeps only the non-LSTM tesseract cores the node worker asks for and drops browser bundles", () => {
    buildSyncTree(dir);
    pruneDeps(dir, { platform: "win32", arch: "x64" });

    const core = join(dir, "tesseract.js-core");
    for (const kept of [
      "package.json",
      "index.js",
      "LICENSE",
      "README.md",
      // tesseract.js 7.0.0's node worker passes a boolean where getCore
      // compares OEM numbers, so it always requires these three.
      "tesseract-core.js",
      "tesseract-core.wasm",
      "tesseract-core-simd.js",
      "tesseract-core-simd.wasm",
      "tesseract-core-relaxedsimd.js",
      "tesseract-core-relaxedsimd.wasm",
    ]) {
      expect(existsSync(join(core, kept))).toBe(true);
    }
    for (const gone of [
      "tesseract-core-lstm.js",
      "tesseract-core-lstm.wasm",
      "tesseract-core-simd-lstm.js",
      "tesseract-core-simd-lstm.wasm",
      "tesseract-core-relaxedsimd-lstm.js",
      "tesseract-core-relaxedsimd-lstm.wasm",
      "tesseract-core.wasm.js",
      "tesseract-core-lstm.wasm.js",
      "tesseract-core-simd-lstm.wasm.js",
      "tesseract-core-relaxedsimd-lstm.wasm.js",
    ]) {
      expect(existsSync(join(core, gone))).toBe(false);
    }
  });

  it("prunes the hashed better-sqlite3 copy Next traces into .next/node_modules", () => {
    touch(
      dir,
      "better-sqlite3-90e2652d1716b047/package.json",
      "better-sqlite3-90e2652d1716b047/lib/index.js",
      "better-sqlite3-90e2652d1716b047/prebuilds/win32-x64.node",
      "better-sqlite3-90e2652d1716b047/prebuilds/linux-x64.node",
    );

    pruneDeps(dir, { platform: "win32", arch: "x64" });

    const traced = join(dir, "better-sqlite3-90e2652d1716b047");
    expect(existsSync(join(traced, "prebuilds/win32-x64.node"))).toBe(true);
    expect(existsSync(join(traced, "prebuilds/linux-x64.node"))).toBe(false);
    expect(existsSync(join(traced, "lib/index.js"))).toBe(true);
  });

  it("ignores a tree that has no such packages", () => {
    const empty = join(dir, "empty");
    mkdirSync(empty);

    expect(pruneDeps(empty, { platform: "win32", arch: "x64" })).toEqual([]);
  });

  it("prunes the next server tree shape without tesseract packages", () => {
    buildNextTree(dir);

    pruneDeps(dir, { platform: "win32", arch: "x64" });

    expect(existsSync(join(dir, "@img/sharp-wasm32"))).toBe(false);
    expect(existsSync(join(dir, "better-sqlite3/prebuilds/win32-x64.node"))).toBe(true);
    expect(existsSync(join(dir, "better-sqlite3/prebuilds/linux-x64.node"))).toBe(false);
    expect(existsSync(join(dir, "better-sqlite3/lib/index.js"))).toBe(true);
    expect(existsSync(join(dir, "sharp/package.json"))).toBe(true);
  });
});

describe("missingRequired", () => {
  it("accepts a pruned sync tree", () => {
    buildSyncTree(dir);
    pruneDeps(dir, { platform: "win32", arch: "x64" });

    expect(missingRequired(dir, "sync", { platform: "win32", arch: "x64" })).toEqual([]);
  });

  it("names a missing tesseract core file in a sync tree", () => {
    buildSyncTree(dir);
    pruneDeps(dir, { platform: "win32", arch: "x64" });
    rmSync(join(dir, "tesseract.js-core/tesseract-core-relaxedsimd.wasm"));

    expect(missingRequired(dir, "sync", { platform: "win32", arch: "x64" })).toEqual([
      "tesseract.js-core/tesseract-core-relaxedsimd.wasm",
    ]);
  });

  it("names a sync tree whose sharp lost its native libraries", () => {
    buildSyncTree(dir);
    pruneDeps(dir, { platform: "win32", arch: "x64" });
    rmSync(join(dir, "@img/sharp-win32-x64/lib/libvips-42.dll"));
    rmSync(join(dir, "@img/sharp-win32-x64/lib/libvips-cpp-8.18.8.dll"));

    expect(missingRequired(dir, "sync", { platform: "win32", arch: "x64" })).toEqual([
      "@img/sharp-win32-x64/lib/libvips*.dll",
    ]);
  });

  it("names a sync tree whose sharp lost its native module", () => {
    buildSyncTree(dir);
    pruneDeps(dir, { platform: "win32", arch: "x64" });
    rmSync(join(dir, "@img/sharp-win32-x64/lib/sharp-win32-x64-0.35.6.node"));

    expect(missingRequired(dir, "sync", { platform: "win32", arch: "x64" })).toEqual([
      "@img/sharp-win32-x64/lib/sharp-win32-x64-*.node",
    ]);
  });

  it("refuses to check a sync tree without a target", () => {
    buildSyncTree(dir);
    const missingWithoutTarget = missingRequired as unknown as (
      depsDir: string,
      kind: "sync",
    ) => string[];

    expect(() => missingWithoutTarget(dir, "sync")).toThrow(/target/);
  });

  it("checks only the core files in a next tree", () => {
    buildNextTree(dir);
    pruneDeps(dir, { platform: "win32", arch: "x64" });

    expect(missingRequired(dir, "next", { platform: "win32", arch: "x64" })).toEqual([]);

    rmSync(join(dir, "better-sqlite3/prebuilds/win32-x64.node"));
    expect(missingRequired(dir, "next", { platform: "win32", arch: "x64" })).toEqual([
      "better-sqlite3/prebuilds/win32-x64.node",
    ]);
  });
});
