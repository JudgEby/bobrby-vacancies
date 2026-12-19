import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "app");
const SHARED_DIRS = ["_components", "_ui", "_data"];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(path);
  }
  return out;
}

/** Patterns the shared UI and client data code must never import. */
const FORBIDDEN = [
  /from\s+["']next(?:\/|["'])/,
  /from\s+["']node:/,
  /from\s+["']@capacitor\//,
  /from\s+["']@capacitor-community\//,
  /from\s+["']@?\/?adapters\//,
  /from\s+["'](?:electron|better-sqlite3|sharp|tesseract\.js)["']/,
];

describe("shared UI boundary", () => {
  it("imports no Next, Node or platform adapter module from shared UI or data code", () => {
    const violations: string[] = [];
    for (const dir of SHARED_DIRS) {
      for (const file of sourceFiles(join(ROOT, dir))) {
        const text = readFileSync(file, "utf8");
        for (const pattern of FORBIDDEN) {
          if (pattern.test(text)) {
            violations.push(`${file.replace(process.cwd() + "\\", "").replace(process.cwd() + "/", "")} matches ${pattern}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
