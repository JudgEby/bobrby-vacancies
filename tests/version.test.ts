import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { appVersion, UNKNOWN_VERSION } from "../lib/version";

const source = readFileSync(join(process.cwd(), "lib", "version.ts"), "utf8");

afterEach(() => {
  delete process.env.NEXT_PUBLIC_APP_VERSION;
});

describe("appVersion", () => {
  it("reads the version Next.js baked in from the environment", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "1.1.0";
    expect(appVersion()).toBe("1.1.0");
  });

  it("falls back to a valid version when the build had none", () => {
    expect(appVersion()).toBe(UNKNOWN_VERSION);
    process.env.NEXT_PUBLIC_APP_VERSION = "   ";
    expect(appVersion()).toBe(UNKNOWN_VERSION);
  });

  it("keeps the direct process.env lookup Next.js can inline at build time", () => {
    expect(source).toContain("process.env.NEXT_PUBLIC_APP_VERSION");
    expect(source).toMatch(/export function appVersion\(\): string/);
  });
});
