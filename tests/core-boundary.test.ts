import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const CORE = join(ROOT, "core");

function filesUnder(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...filesUnder(full));
    else if (entry.endsWith(".ts")) files.push(full);
  }
  return files;
}

const MODULE_SPECIFIER_PATTERNS = [
  /(?:^|\n)\s*(?:import|export)[^"'\n]*?from\s+["']([^"']+)["']/g,
  /(?:^|\n)\s*import\s+["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];

const FORBIDDEN_PACKAGES = [
  "better-sqlite3",
  "electron",
  "next",
  "sharp",
  "tesseract.js",
];

function specifiersOf(source: string): string[] {
  const found: string[] = [];
  for (const pattern of MODULE_SPECIFIER_PATTERNS) {
    for (const match of source.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

function violationsOf(source: string): string[] {
  const violations: string[] = [];
  for (const specifier of specifiersOf(source)) {
    if (specifier.startsWith("node:")) violations.push(`imports ${specifier}`);
    if (
      FORBIDDEN_PACKAGES.some(
        (name) => specifier === name || specifier.startsWith(`${name}/`),
      )
    ) {
      violations.push(`imports ${specifier}`);
    }
    if (
      specifier.includes("../lib") ||
      specifier.includes("../../lib") ||
      specifier.includes("../adapters") ||
      specifier.includes("../../adapters")
    ) {
      violations.push(`imports ${specifier}`);
    }
  }
  if (/\bBuffer\b/.test(source)) violations.push("uses Buffer");
  if (/\bprocess\./.test(source)) violations.push("uses process");
  return violations;
}

describe("shared core boundary", () => {
  const files = filesUnder(CORE);

  it("contains the shared domain, port and use-case entry files", () => {
    for (const entry of [
      "domain/cards.ts",
      "ports/repositories.ts",
      "use-cases/ocr-pass.ts",
      "use-cases/sync.ts",
    ]) {
      expect(existsSync(join(CORE, entry))).toBe(true);
    }
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it("imports no platform modules, no lib or adapters and uses no Node globals", () => {
    const violations: string[] = [];
    for (const file of files) {
      for (const violation of violationsOf(readFileSync(file, "utf8"))) {
        violations.push(`${relative(ROOT, file).replaceAll("\\", "/")}: ${violation}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("recognises a forbidden import in a sample source", () => {
    expect(violationsOf('import Database from "better-sqlite3";')).toEqual([
      "imports better-sqlite3",
    ]);
    expect(violationsOf('import { readFileSync } from "node:fs";')).toEqual([
      "imports node:fs",
    ]);
    expect(violationsOf("const b = Buffer.from('x');")).toEqual(["uses Buffer"]);
    expect(violationsOf("process.pid")).toEqual(["uses process"]);
    expect(violationsOf('import { x } from "../lib/repository";')).toEqual([
      'imports ../lib/repository',
    ]);
  });
});
