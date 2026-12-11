import { describe, expect, it } from "vitest";

import { shortenDiagnostics, startupDetail } from "../electron/diagnostics";

describe("shortenDiagnostics", () => {
  it("keeps the error line and drops the stack below it", () => {
    const stack = Array.from({ length: 20 }, (_, i) => `    at frame${i} (node:internal/x.js:1:1)`);
    const text = [
      "the local server did not answer on 127.0.0.1:58579 in 30000 ms (last: fetch failed)",
      "node:internal/modules/cjs/loader:1587",
      "  throw err;",
      "Error: Cannot find module 'next'",
      "Require stack:",
      "- E:\\Progs\\resources\\next\\server.js",
      ...stack,
    ].join("\n");

    const short = shortenDiagnostics(text);

    expect(short).toContain("Cannot find module 'next'");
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
    const detail = startupDetail("Error: Cannot find module 'next'\n    at x");

    expect(detail).toContain("Сервер программы не запустился");
    expect(detail).toContain("Cannot find module 'next'");
    expect(detail).not.toContain("    at x");
  });

  it("explains a silent timeout without technical text", () => {
    const detail = startupDetail(
      "the local server did not answer on 127.0.0.1:58579 in 30000 ms (last: fetch failed)",
    );

    expect(detail).toContain("Сервер программы не запустился");
    expect(detail).toContain("Проверьте, что папка программы распакована целиком");
    expect(detail).not.toContain("127.0.0.1");
  });
});
