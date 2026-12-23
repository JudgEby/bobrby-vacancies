import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase } from "../lib/db";
import {
  getSetting,
  getTextScalePercent,
  getTheme,
  isAutoSyncEnabled,
  parseTextScale,
  setAutoSyncEnabled,
  setSetting,
  setTextScalePercent,
  setTheme,
  THEME_KEY,
} from "../lib/settings";
import type { ThemeId } from "../core/domain/settings";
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
    // A pre-versioning database (user_version 0) from the build before this
    // phase: an old action_log and no settings table at all.
    const old = new Database(file);
    old.exec(`CREATE TABLE action_log (
      id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, action TEXT NOT NULL,
      vacancy_id INTEGER, unp TEXT, title TEXT NOT NULL, company TEXT,
      prev_status TEXT, next_status TEXT)`);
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

describe("text scale", () => {
  it("reads 100 % when nothing was ever saved", () => {
    expect(getTextScalePercent(test.db)).toBe(100);
    expect(getSetting(test.db, "text-scale-percent")).toBeNull();
  });

  it("keeps the percent the owner chose", () => {
    setTextScalePercent(test.db, 120, new Date("2026-12-10T09:00:00.000Z"));
    expect(getTextScalePercent(test.db)).toBe(120);
    expect(getSetting(test.db, "text-scale-percent")).toBe("120");
  });

  it("accepts only the 5 % grid between 90 and 150", () => {
    for (const percent of [90, 95, 100, 105, 150]) {
      expect(parseTextScale(String(percent))).toBe(percent);
    }
    for (const value of [null, "", "abc", "70", "85", "155", "107", "1.1", "-110"]) {
      expect(parseTextScale(value)).toBeNull();
    }
  });

  it("falls back to 100 % when the stored value cannot be trusted", () => {
    setSetting(test.db, "text-scale-percent", "107");
    expect(getTextScalePercent(test.db)).toBe(100);

    setSetting(test.db, "text-scale-percent", "should be a number");
    expect(getTextScalePercent(test.db)).toBe(100);
  });

  it("refuses a percent outside the grid instead of stretching the page", () => {
    setTextScalePercent(test.db, 70);
    expect(getTextScalePercent(test.db)).toBe(100);
  });
});

describe("theme", () => {
  it("starts on the light theme when nothing was saved", () => {
    expect(getTheme(test.db)).toBe("light");
    expect(getSetting(test.db, THEME_KEY)).toBeNull();
  });

  it("keeps the chosen theme across restarts", () => {
    setTheme(test.db, "cocoa", new Date("2026-12-10T09:00:00.000Z"));
    expect(getTheme(test.db)).toBe("cocoa");
    expect(getSetting(test.db, THEME_KEY)).toBe("cocoa");

    setTheme(test.db, "sea-mist");
    expect(getTheme(test.db)).toBe("sea-mist");
  });

  it("falls back to light when the stored value is not one of the themes", () => {
    setSetting(test.db, THEME_KEY, "neon");
    expect(getTheme(test.db)).toBe("light");
  });

  it("ignores a theme outside the list instead of storing it", () => {
    setTheme(test.db, "neon" as ThemeId);
    expect(getSetting(test.db, THEME_KEY)).toBeNull();
    expect(getTheme(test.db)).toBe("light");
  });
});
