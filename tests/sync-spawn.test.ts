import { delimiter, join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildSyncSpawn } from "../lib/sync-control";

describe("buildSyncSpawn", () => {
  it("runs the TypeScript entry through tsx during development", () => {
    const spawn = buildSyncSpawn({}, "/repo");

    expect(spawn.command).toBe(process.execPath);
    expect(spawn.args).toEqual(["--import", "tsx", "scripts/sync.ts"]);
    expect(spawn.cwd).toBe("/repo");
    expect(spawn.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(spawn.env.NODE_PATH).toBeUndefined();
  });

  it("runs the bundled entry with Electron's own Node in a packaged app", () => {
    const spawn = buildSyncSpawn(
      { BOBRBY_SYNC_ENTRY: "/app/resources/sync/sync.cjs" },
      "/app",
    );

    expect(spawn.command).toBe(process.execPath);
    expect(spawn.args).toEqual(["/app/resources/sync/sync.cjs"]);
    expect(spawn.env.ELECTRON_RUN_AS_NODE).toBe("1");
  });

  it("puts the crawl's own dependency folder ahead of the inherited NODE_PATH", () => {
    const bundle = join("/app", "resources", "sync", "sync.cjs");
    const syncDeps = join("/app", "resources", "sync", "deps");
    const nextDeps = join("/app", "resources", "next", "deps");

    const spawn = buildSyncSpawn(
      {
        BOBRBY_SYNC_ENTRY: bundle,
        NODE_PATH: [nextDeps, syncDeps].join(delimiter),
      },
      "/app",
    );

    // The server's traced sharp has no libvips DLLs, so it must not win.
    expect(spawn.env.NODE_PATH).toBe([syncDeps, nextDeps].join(delimiter));
  });

  it("drops a differently spelled copy of the crawl's own dependency folder", () => {
    const bundle = join("/app", "resources", "sync", "sync.cjs");
    const syncDeps = join("/app", "resources", "sync", "deps");
    const nextDeps = join("/app", "resources", "next", "deps");
    const variant =
      process.platform === "win32" ? `${syncDeps.toUpperCase()}\\` : `${syncDeps}/`;

    const spawn = buildSyncSpawn(
      { BOBRBY_SYNC_ENTRY: bundle, NODE_PATH: [variant, nextDeps].join(delimiter) },
      "/app",
    );

    expect(spawn.env.NODE_PATH).toBe([syncDeps, nextDeps].join(delimiter));
  });

  it("sets NODE_PATH to the crawl's own dependency folder when none is inherited", () => {
    const bundle = join("/app", "resources", "sync", "sync.cjs");
    const syncDeps = join("/app", "resources", "sync", "deps");

    const spawn = buildSyncSpawn({ BOBRBY_SYNC_ENTRY: bundle }, "/app");

    expect(spawn.env.NODE_PATH).toBe(syncDeps);
  });

  it("does not mutate the environment it is given", () => {
    const env = { BOBRBY_SYNC_ENTRY: "/app/sync.cjs" };

    buildSyncSpawn(env, "/app");

    expect(env).toEqual({ BOBRBY_SYNC_ENTRY: "/app/sync.cjs" });
  });
});
