import type Database from "better-sqlite3";

/**
 * Preferences that belong to the database rather than to one browser: the page
 * render, the API route and the crawl all read the same row, and the choice
 * survives a restart, a second tab and a cleared cache.
 */
export const AUTO_SYNC_KEY = "auto-sync-enabled";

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

/**
 * The text size the owner picked, as a whole percent. The slider moves on a
 * 5 % grid between 90 and 150, so a value outside that grid is not something
 * this app ever wrote: it reads as the default rather than stretching the page.
 */
export const TEXT_SCALE_KEY = "text-scale-percent";
export const TEXT_SCALE_MIN = 90;
export const TEXT_SCALE_MAX = 150;
export const TEXT_SCALE_STEP = 5;
export const TEXT_SCALE_DEFAULT = 100;

/** Every percent the slider may store, in order. */
export const TEXT_SCALE_VALUES: number[] = Array.from(
  { length: (TEXT_SCALE_MAX - TEXT_SCALE_MIN) / TEXT_SCALE_STEP + 1 },
  (_, index) => TEXT_SCALE_MIN + index * TEXT_SCALE_STEP,
);

/** A stored percent, or null when the text is not one this app wrote. */
export function parseTextScale(value: string | null): number | null {
  if (value === null) return null;
  if (!/^\d+$/.test(value)) return null;
  const percent = Number(value);
  return TEXT_SCALE_VALUES.includes(percent) ? percent : null;
}

/** The saved percent, or 100 % when the row is missing or unusable. */
export function getTextScalePercent(db: Database.Database): number {
  return parseTextScale(getSetting(db, TEXT_SCALE_KEY)) ?? TEXT_SCALE_DEFAULT;
}

/** Stores the percent; a value outside the grid is ignored, not clamped. */
export function setTextScalePercent(
  db: Database.Database,
  percent: number,
  now: Date = new Date(),
): void {
  if (!TEXT_SCALE_VALUES.includes(percent)) return;
  setSetting(db, TEXT_SCALE_KEY, String(percent), now);
}
