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

/**
 * The colour theme the owner picked. The value is a palette id that the
 * stylesheet names (`[data-theme="..."]`), the desktop window reads for its
 * background and the settings list shows as its swatch; an id no palette
 * answers to reads as the light theme.
 */
export const THEME_KEY = "theme";
export const THEME_IDS = [
  "light",
  "dark-paper",
  "graphite",
  "midnight",
  "twilight",
  "cocoa",
  "sea-mist",
] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const THEME_DEFAULT: ThemeId = "light";

/** A stored theme id, or null when it is not one of the palettes. */
export function parseTheme(value: string | null): ThemeId | null {
  if (value === null) return null;
  return (THEME_IDS as readonly string[]).includes(value) ? (value as ThemeId) : null;
}
