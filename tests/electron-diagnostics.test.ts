import { describe, expect, it } from "vitest";

import { shortenDiagnostics, startupDetail } from "../electron/diagnostics";

describe("shortenDiagnostics", () => {
  it("keeps the error line and drops the stack below it", () => {
    const stack = Array.from({ length: 20 }, (_, i) => `    at frame${i} (node:internal/x.js:1:1)`);
    const text = [
      "error opening the database",
      "node:internal/modules/cjs/loader:1587",
      "  throw err;",
      "Error: Cannot find module 'better-sqlite3'",
      "Require stack:",
      "- E:\\Progs\\resources\\app\\build\\desktop\\main.cjs",
      ...stack,
    ].join("\n");

    const short = shortenDiagnostics(text);

    expect(short).toContain("Cannot find module 'better-sqlite3'");
    expect(short).not.toContain("frame19");
    expect(short.split("\n").length).toBeLessThanOrEqual(8);
  });

  it("keeps the last lines when there is no error line", () => {
    const short = shortenDiagnostics("one\ntwo\nthree", 2);
    expect(short).toBe("two\nthree");
  });

  it("returns an empty string for empty output", () => {
    expect(shortenDiagnostics("")).toBe("");
  });
});

describe("startupDetail", () => {
  it("puts the real error under a Russian sentence", () => {
    const detail = startupDetail("Error: Cannot find module 'better-sqlite3'\n    at x");

    expect(detail).toContain("Не удалось запустить программу");
    expect(detail).toContain("Cannot find module 'better-sqlite3'");
    expect(detail).not.toContain("    at x");
  });

  it("explains a start without details without technical text", () => {
    const detail = startupDetail("");

    expect(detail).toContain("Не удалось запустить программу");
    expect(detail).toContain("Проверьте, что папка программы распакована целиком");
  });
});
