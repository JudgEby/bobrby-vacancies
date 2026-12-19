import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const PUB = join(ROOT, "web", "public");
const TESS = join(PUB, "tesseract");
const DATA = join(PUB, "tessdata");

function runAssets(): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, [join(ROOT, "scripts", "web-assets.mjs")], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("web asset pipeline", () => {
  it("copies the OCR worker, the three LSTM core variants and the raw English model", () => {
    const first = runAssets();
    expect(first.status).toBe(0);

    expect(existsSync(join(TESS, "worker.min.js"))).toBe(true);
    expect(readdirSync(TESS).sort()).toEqual([
      "tesseract-core-lstm.wasm",
      "tesseract-core-lstm.wasm.js",
      "tesseract-core-relaxedsimd-lstm.wasm",
      "tesseract-core-relaxedsimd-lstm.wasm.js",
      "tesseract-core-simd-lstm.wasm",
      "tesseract-core-simd-lstm.wasm.js",
      "worker.min.js",
    ]);

    const model = readFileSync(join(DATA, "eng.traineddata"));
    expect(model.length).toBe(5_199_098);
    expect(model[0]).not.toBe(0x1f);
    expect(existsSync(join(DATA, "eng.traineddata.gz"))).toBe(false);
  });

  it("is idempotent: a second run copies nothing", () => {
    expect(runAssets().status).toBe(0);
    const before = statSync(join(DATA, "eng.traineddata")).mtimeMs;
    const second = runAssets();
    expect(second.status).toBe(0);
    expect(second.output).toMatch(/copied 0/);
    expect(statSync(join(DATA, "eng.traineddata")).mtimeMs).toBe(before);
  });

  it("keeps generated assets out of git", () => {
    for (const path of ["web/public/tesseract/worker.min.js", "web/public/tessdata/eng.traineddata"]) {
      const ignored = spawnSync("git", ["check-ignore", "-q", path], { cwd: ROOT });
      expect(ignored.status).toBe(0);
    }
  });
});
