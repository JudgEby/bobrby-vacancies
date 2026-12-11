import { describe, expect, it } from "vitest";

import { buildSyncSpawn } from "../lib/sync-control";

describe("buildSyncSpawn", () => {
  it("runs the TypeScript entry through tsx during development", () => {
    const spawn = buildSyncSpawn({}, "/repo");

    expect(spawn.command).toBe(process.execPath);
    expect(spawn.args).toEqual(["--import", "tsx", "scripts/sync.ts"]);
    expect(spawn.cwd).toBe("/repo");
    expect(spawn.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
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

  it("does not mutate the environment it is given", () => {
    const env = { BOBRBY_SYNC_ENTRY: "/app/sync.cjs" };

    buildSyncSpawn(env, "/app");

    expect(env).toEqual({ BOBRBY_SYNC_ENTRY: "/app/sync.cjs" });
  });
});
