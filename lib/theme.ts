import {
  parseTheme,
  THEME_DEFAULT,
  THEME_IDS,
  THEME_KEY,
  type ThemeId,
} from "./settings";

export { parseTheme, THEME_DEFAULT, THEME_IDS, THEME_KEY, type ThemeId };

/** The root attribute the stylesheet's `[data-theme=...]` blocks answer to. */
export const THEME_ATTRIBUTE = "data-theme";

/**
 * Where the static UI keeps the last theme it drew. It is only a head start
 * against a light flash before the database answers; the saved row stays in
 * SQLite, and the inline script in `web/index.html` reads the same key.
 */
export const THEME_CACHE_KEY = "bobrby-theme";

export interface ThemePalette {
  /** The page background: also the colour the desktop window paints while loading. */
  paper: string;
  /** The link and button colour the settings swatch shows beside the paper. */
  accent: string;
}

/**
 * The colours the settings list needs to draw each swatch, and the window
 * background of the desktop shell. The answers of `globals.css` must match
 * these hex values; `tests/theme.test.ts` checks that they do.
 */
export const THEME_PALETTES: Record<ThemeId, ThemePalette> = {
  light: { paper: "#fbf8f2", accent: "#2f6f4f" },
  "dark-paper": { paper: "#1a1612", accent: "#7ec89e" },
  graphite: { paper: "#17181a", accent: "#7cc8a2" },
  midnight: { paper: "#101823", accent: "#79c7ac" },
  twilight: { paper: "#33373d", accent: "#86d1aa" },
  cocoa: { paper: "#37322b", accent: "#8ed2a8" },
  "sea-mist": { paper: "#2d353e", accent: "#7fd0b4" },
};

/** The window background of a theme: its page paper. */
export function themePaper(theme: ThemeId): string {
  return THEME_PALETTES[theme].paper;
}

/** Puts the theme on the document so every `[data-theme]` rule in `globals.css` applies. */
export function applyTheme(theme: ThemeId, root: HTMLElement): void {
  root.setAttribute(THEME_ATTRIBUTE, theme);
}

/** The option an arrow, Home or End key moves a radio group to, or null for any other key. */
export function themeIndexForKey(key: string, index: number): number | null {
  const count = THEME_IDS.length;
  if (key === "ArrowDown" || key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowUp" || key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Storage can be switched off for the origin; the attribute still works.
    return null;
  }
}

/** The last theme this browser drew, when it is one of the palettes. */
export function cachedTheme(storage: Storage | null = browserStorage()): ThemeId | null {
  if (storage === null) return null;
  try {
    return parseTheme(storage.getItem(THEME_CACHE_KEY));
  } catch {
    return null;
  }
}

/** Remembers the drawn theme for the next start; a full or locked storage is ignored. */
export function rememberTheme(theme: ThemeId, storage: Storage | null = browserStorage()): void {
  if (storage === null) return;
  try {
    storage.setItem(THEME_CACHE_KEY, theme);
  } catch {
    // Nothing breaks: the next start waits for the sidebar answer instead.
  }
}

/** What the theme list knows: the theme on screen and the one the server holds. */
export interface ThemeView {
  /** The theme drawn on the page and marked in the list. */
  shown: ThemeId;
  /** The theme the database holds: what a refused save goes back to. */
  saved: ThemeId;
}

export function initialThemeView(theme: ThemeId): ThemeView {
  return { shown: theme, saved: theme };
}

/**
 * The owner picked a theme. The page turns at once, and `store` names the
 * request to send — null when the pick only returned to the saved theme.
 */
export function chooseTheme(
  view: ThemeView,
  theme: ThemeId,
): { view: ThemeView; store: ThemeId | null } {
  return {
    view: { ...view, shown: theme },
    store: theme === view.saved ? null : theme,
  };
}

/**
 * The server stored `theme`. The saved theme is the one the request carried,
 * not whatever the owner picked while the request was in flight.
 */
export function acceptTheme(view: ThemeView, theme: ThemeId): ThemeView {
  return { ...view, saved: theme };
}

/**
 * What a failed save leaves on screen. A newer pick waiting its turn is the
 * owner's latest word, so the old theme must not flash back; with nothing
 * queued the page returns to the theme the database holds.
 */
export function failTheme(view: ThemeView, moreComing: boolean): ThemeView | null {
  return moreComing ? null : { shown: view.saved, saved: view.saved };
}

export const THEME_SAVE_ERROR = "Не удалось сохранить тему. Попробуйте ещё раз.";

export interface ThemeSessionState {
  view: ThemeView;
  /** A save request is on its way. */
  pending: boolean;
  /** The Russian message of a refused save, or null. */
  error: string | null;
}

export interface ThemeSessionDeps {
  setTheme(theme: ThemeId): Promise<{ theme: ThemeId }>;
  /** Paints the page and remembers the theme for the next start. */
  paint(theme: ThemeId): void;
  onChange?: (state: ThemeSessionState) => void;
}

export interface ThemeSession {
  choose(theme: ThemeId): void;
  state(): ThemeSessionState;
}

/**
 * The theme picker's save queue, separate from React so the ordering can be
 * tested. One theme is saved at a time: choices made while a request is out
 * wait in a single slot, and the newest one goes next. A confirmed save paints
 * the shown theme again — a sidebar reload that landed while the request was
 * out must not leave the page on the old palette. A refusal goes back to the
 * saved theme unless a newer choice is queued behind it.
 */
export function createThemeSession(initial: ThemeId, deps: ThemeSessionDeps): ThemeSession {
  let view = initialThemeView(initial);
  let pending = false;
  let error: string | null = null;
  let inFlight = false;
  let queued: ThemeId | null = null;

  function snapshot(): ThemeSessionState {
    return { view, pending, error };
  }

  function emit(): void {
    deps.onChange?.(snapshot());
  }

  function choose(theme: ThemeId): void {
    if (theme === view.shown) return;
    const picked = chooseTheme(view, theme);
    view = picked.view;
    error = null;
    deps.paint(theme);
    emit();
    if (inFlight) {
      queued = theme;
      return;
    }
    if (picked.store !== null) void store(picked.store);
  }

  async function store(theme: ThemeId): Promise<void> {
    inFlight = true;
    pending = true;
    error = null;
    emit();
    try {
      const answer = await deps.setTheme(theme);
      view = acceptTheme(view, answer.theme);
      deps.paint(view.shown);
    } catch {
      const back = failTheme(view, queued !== null);
      if (back !== null) {
        view = back;
        deps.paint(back.shown);
        error = THEME_SAVE_ERROR;
      } else {
        deps.paint(view.shown);
      }
    } finally {
      inFlight = false;
      pending = false;
      emit();
      const next = queued;
      queued = null;
      if (next !== null && next !== view.saved) void store(next);
    }
  }

  return { choose, state: snapshot };
}
