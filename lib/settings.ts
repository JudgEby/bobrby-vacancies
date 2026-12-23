import type Database from "better-sqlite3";

import {
  AUTO_SYNC_KEY,
  parseTextScale,
  parseTheme,
  TEXT_SCALE_KEY,
  THEME_DEFAULT,
  THEME_KEY,
  type ThemeId,
} from "../core/domain/settings";

export {
  AUTO_SYNC_KEY,
  parseTextScale,
  parseTheme,
  TEXT_SCALE_DEFAULT,
  TEXT_SCALE_KEY,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
  TEXT_SCALE_STEP,
  TEXT_SCALE_VALUES,
  THEME_DEFAULT,
  THEME_IDS,
  THEME_KEY,
  type ThemeId,
} from "../core/domain/settings";

/** One stored preference, or null when it was never saved. */
export function getSetting(db: Database.Database, key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row === undefined ? null : row.value;
}

/** Stores one preference; the same key twice updates the row in place. */
export function setSetting(
  db: Database.Database,
  key: string,
  value: string,
  now: Date = new Date(),
): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now.toISOString());
}

/**
 * Whether the list may start a crawl by itself. On by default: the owner asked
 * for fresh data without thinking about it, and a missing row is not a "no".
 */
export function isAutoSyncEnabled(db: Database.Database): boolean {
  return getSetting(db, AUTO_SYNC_KEY) !== "0";
}

export function setAutoSyncEnabled(db: Database.Database, enabled: boolean, now: Date = new Date()): void {
  setSetting(db, AUTO_SYNC_KEY, enabled ? "1" : "0", now);
}

/** The saved percent, or 100 % when the row is missing or unusable. */
export function getTextScalePercent(db: Database.Database): number {
  return parseTextScale(getSetting(db, TEXT_SCALE_KEY)) ?? 100;
}

/** Stores the percent; a value outside the grid is ignored, not clamped. */
export function setTextScalePercent(
  db: Database.Database,
  percent: number,
  now: Date = new Date(),
): void {
  if (!parseTextScale(String(percent))) return;
  setSetting(db, TEXT_SCALE_KEY, String(percent), now);
}

/** The saved theme, or the light one when the row is missing or unusable. */
export function getTheme(db: Database.Database): ThemeId {
  return parseTheme(getSetting(db, THEME_KEY)) ?? THEME_DEFAULT;
}

/** Stores the theme; an id outside the theme list is ignored, not guessed. */
export function setTheme(db: Database.Database, theme: ThemeId, now: Date = new Date()): void {
  if (parseTheme(theme) === null) return;
  setSetting(db, THEME_KEY, theme, now);
}
