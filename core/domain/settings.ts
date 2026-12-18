/**
 * Preferences that belong to the database rather than to one browser: the page
 * render, the API route and the crawl all read the same row, and the choice
 * survives a restart, a second tab and a cleared cache.
 */
export const AUTO_SYNC_KEY = "auto-sync-enabled";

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
