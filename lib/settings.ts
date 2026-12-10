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
