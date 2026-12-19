import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");

function text(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

describe("desktop packaging on the static UI", () => {
  const installer = text("electron-builder.yml");
  const portable = text("electron-builder.portable.yml");
  const build = text("scripts/desktop/build.mjs");
  const shim = text("electron/packaged-better-sqlite3.ts");

  it("ships the static web folder instead of the Next standalone tree", () => {
    for (const config of [installer, portable]) {
      expect(config).not.toContain("build/desktop/next");
      expect(config).not.toContain("to: next");
      expect(config).toMatch(/from:\s*build\/desktop\/web/);
      expect(config).toMatch(/to:\s*web/);
      expect(config).toMatch(/from:\s*build\/desktop\/sync/);
    }
    expect(build).not.toContain(".next");
    expect(build).not.toContain("standalone");
    expect(build).toContain("npm run web:build");
    expect(build).toContain('join(root, "build", "web")');
    expect(build).toContain('join(out, "web")');
  });

  it("bundles better-sqlite3 through the packaged dependency shim", () => {
    expect(build).toContain("packaged-better-sqlite3.ts");
    expect(build).toContain("alias");
    expect(build).toContain("better-sqlite3");
    expect(build).toContain("sync");
    expect(build).toContain("deps");
    expect(build).toContain('"resources/web/index.html"');
    expect(build).not.toContain("next/deps");
  });

  it("prepares NODE_PATH for the main process from resources/sync/deps", () => {
    expect(existsSync(join(ROOT, "electron/packaged-better-sqlite3.ts"))).toBe(true);
    expect(shim).toContain("NODE_PATH");
    expect(shim).toContain("_initPaths");
    expect(shim).toContain("sync");
    expect(shim).toContain("deps");
    expect(shim).toContain("better-sqlite3");
  });

  it("keeps the desktop dev bundle able to resolve better-sqlite3 from the repo", () => {
    const dev = text("scripts/desktop/dev.mjs");
    expect(dev).toContain("better-sqlite3");
    expect(dev).toContain("external");
  });

  it("bundles and runs a packaged smoke test for the runtime SQLite shim", () => {
    expect(existsSync(join(ROOT, "scripts/desktop/smoke-main.ts"))).toBe(true);
    const smoke = text("scripts/desktop/smoke-main.ts");
    expect(smoke).toContain('from "better-sqlite3"');
    expect(smoke).toContain("SELECT 1");
    expect(smoke).toContain("smoke-main: ok");
    expect(build).toContain("smoke-main.ts");
    expect(build).toContain("smoke-main.cjs");
    expect(build).toContain("packaged-better-sqlite3.ts");
    expect(build).toContain('NODE_PATH: ""');
    expect(build).toContain("smoke-main: ok");
  });

  it("no longer asks Next for a standalone build the desktop does not use", () => {
    const nextConfig = text("next.config.ts");
    expect(nextConfig).not.toContain('output: "standalone"');
    expect(nextConfig).not.toContain("outputFileTracingExcludes");
    expect(nextConfig).toContain("serverExternalPackages");
  });
});
