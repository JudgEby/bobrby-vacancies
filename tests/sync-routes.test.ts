import type Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as postSettings } from "../app/api/settings/route";
import { POST as postCancel } from "../app/api/sync/cancel/route";
import { GET as getSyncStatus } from "../app/api/sync/status/route";
import { closeDatabase, getDatabase } from "../lib/db";
import { getSetting, getTextScalePercent, isAutoSyncEnabled } from "../lib/settings";
import { startSyncResponse } from "../lib/sync-control";
import { getCurrentSyncRun, startSyncRun } from "../lib/sync-runs";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let dir: string;
let db: Database.Database;

beforeEach(() => {
  // The status route reads the real clock to decide what is due, so the test
  // pins that clock instead of hoping the moment of the run matches NOW.
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  dir = mkdtempSync(join(tmpdir(), "bobrby-sync-routes-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  db = getDatabase();
});

afterEach(() => {
  vi.useRealTimers();
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

function postSettingsBody(body: unknown): Promise<Response> {
  return postSettings(
    new Request("http://localhost/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("startSyncResponse", () => {
  it("answers 202 with the process number when the crawl was started", async () => {
    const response = startSyncResponse(db, () => 5150, NOW);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ok: true, pid: 5150 });
  });

  it("answers 409 with the running run when the lock is held", async () => {
    const run = startSyncRun(db, null, new Date(NOW.getTime() - 60_000));
    const launch = vi.fn(() => 5150);
    const response = startSyncResponse(db, launch, NOW);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "sync already running", currentRunId: run.id });
    expect(launch).not.toHaveBeenCalled();
  });

  it("answers 500 with the reason when the process could not start", async () => {
    const response = startSyncResponse(
      db,
      () => {
        throw new Error("spawn ENOENT");
      },
      NOW,
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "spawn ENOENT" });
  });
});

describe("GET /api/sync/status", () => {
  it("reports the switch, the due flag and the running run", async () => {
    startSyncRun(db, null, new Date(NOW.getTime() - 60_000));
    const response = await getSyncStatus();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.autoSyncEnabled).toBe(true);
    expect(body.autoSyncDue).toBe(false);
    expect(body.current.status).toBe("running");
  });

  it("never lets the browser serve a stale answer", async () => {
    const response = await getSyncStatus();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("POST /api/sync/cancel", () => {
  it("cancels the running crawl and closes its row", async () => {
    startSyncRun(db, null, new Date(NOW.getTime() - 60_000));

    const response = await postCancel();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ cancelled: true, pid: null });
    expect(getCurrentSyncRun(db)).toBeNull();
  });

  it("answers that nothing was running when the lock is free", async () => {
    const response = await postCancel();

    expect(await response.json()).toEqual({ cancelled: false, pid: null });
  });
});

describe("POST /api/settings", () => {
  it("turns the automatic refresh off and on", async () => {
    const off = await postSettingsBody({ autoSync: false });
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ ok: true, autoSync: false });
    expect(isAutoSyncEnabled(db)).toBe(false);

    const on = await postSettingsBody({ autoSync: true });
    expect(on.status).toBe(200);
    expect(isAutoSyncEnabled(db)).toBe(true);
  });

  it("rejects an unknown shape with 400 and keeps the switch as it was", async () => {
    expect((await postSettingsBody({ autoSync: "no" })).status).toBe(400);
    expect((await postSettingsBody({ autoSync: false, extra: 1 })).status).toBe(400);
    expect((await postSettingsBody({})).status).toBe(400);
    expect(isAutoSyncEnabled(db)).toBe(true);
  });

  it("rejects a body that is not JSON", async () => {
    const response = await postSettings(
      new Request("http://localhost/api/settings", { method: "POST", body: "{" }),
    );
    expect(response.status).toBe(400);
  });

  it("saves the text size the slider sends", async () => {
    const response = await postSettingsBody({ textScale: 120 });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, textScale: 120 });
    expect(getTextScalePercent(db)).toBe(120);
  });

  it("rejects a text size outside the 5 % grid and keeps the saved one", async () => {
    await postSettingsBody({ textScale: 115 });
    for (const textScale of [107, 70, 155, "110", 110.5, null, true]) {
      const response = await postSettingsBody({ textScale });
      expect(response.status).toBe(400);
    }
    expect(getTextScalePercent(db)).toBe(115);
  });

  it("rejects a body that mixes both settings or carries a spare key", async () => {
    for (const body of [
      { textScale: 110, autoSync: true },
      { textScale: 110, extra: 1 },
      { textScale: undefined },
      { theme: "cocoa", autoSync: true },
    ]) {
      expect((await postSettingsBody(body)).status).toBe(400);
    }
    expect(getTextScalePercent(db)).toBe(100);
  });

  it("saves the chosen theme", async () => {
    const response = await postSettingsBody({ theme: "cocoa" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, theme: "cocoa" });
    expect(getSetting(db, "theme")).toBe("cocoa");

    const light = await postSettingsBody({ theme: "light" });
    expect(light.status).toBe(200);
    expect(getSetting(db, "theme")).toBe("light");
  });

  it("rejects an unknown or non-string theme and keeps the saved one", async () => {
    await postSettingsBody({ theme: "graphite" });
    for (const theme of ["neon", "LIGHT", "", null, 42, true, ["cocoa"]]) {
      const response = await postSettingsBody({ theme });
      expect(response.status).toBe(400);
    }
    expect(getSetting(db, "theme")).toBe("graphite");
  });
});
