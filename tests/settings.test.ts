import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase } from "../lib/db";
import { getSetting, isAutoSyncEnabled, setAutoSyncEnabled, setSetting } from "../lib/settings";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

let test: TestDatabase;

beforeEach(() => {
  test = createTestDatabase();
});

afterEach(() => test.close());

describe("settings", () => {
  it("turns the automatic refresh on when nothing was ever saved", () => {
    expect(isAutoSyncEnabled(test.db)).toBe(true);
    expect(getSetting(test.db, "auto-sync-enabled")).toBeNull();
  });

  it("keeps the switch off after it was switched off", () => {
    setAutoSyncEnabled(test.db, false, new Date("2026-12-10T09:00:00.000Z"));
    expect(isAutoSyncEnabled(test.db)).toBe(false);
    expect(getSetting(test.db, "auto-sync-enabled")).toBe("0");

    setAutoSyncEnabled(test.db, true);
    expect(isAutoSyncEnabled(test.db)).toBe(true);
    expect(getSetting(test.db, "auto-sync-enabled")).toBe("1");
  });

  it("overwrites a value instead of adding a second row", () => {
    setSetting(test.db, "auto-sync-enabled", "0");
    setSetting(test.db, "auto-sync-enabled", "1");
    const rows = test.db.prepare("SELECT COUNT(*) AS c FROM settings").get();
    expect(rows).toEqual({ c: 1 });
  });

  it("adds the table to a database created before settings existed", () => {
    const dir = mkdtempSync(join(tmpdir(), "bobrby-old-"));
    const file = join(dir, "app.db");
    // A database from the build before this phase: every table except settings.
    const old = openDatabase(file);
    old.exec("DROP TABLE settings");
    old.close();

    const reopened = openDatabase(file);
    try {
      expect(isAutoSyncEnabled(reopened)).toBe(true);
      expect(reopened.prepare("SELECT name FROM sqlite_master WHERE name = 'settings'").get()).toEqual({
        name: "settings",
      });
    } finally {
      reopened.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
