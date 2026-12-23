"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { useRuntime } from "@/app/_ui/runtime";
import {
  applyTheme,
  createThemeSession,
  rememberTheme,
  THEME_IDS,
  THEME_PALETTES,
  themeIndexForKey,
  type ThemeId,
  type ThemeSessionState,
} from "@/lib/theme";

export interface ThemeControlProps {
  /** The theme the server read from the database: what the page is drawn with. */
  initialTheme: ThemeId;
}

const THEME_NAMES: Record<ThemeId, string> = {
  light: "Светлая",
  "dark-paper": "Тёмная бумага",
  graphite: "Графит",
  midnight: "Полночь",
  twilight: "Сумерки",
  cocoa: "Какао",
  "sea-mist": "Морская дымка",
};

/**
 * «Оформление»: the radio group of palettes in the settings view.
 *
 * One press turns the whole page at once — the root `data-theme` attribute
 * switches every token in `globals.css` — and posts the id to `/api/settings`.
 * `createThemeSession` in `lib/theme.ts` owns the queue: a newer pick waits
 * its turn, a refused save goes back to the theme the database holds, and a
 * confirmed save repaints the page in case a reload crossed the request.
 * Arrow keys move the choice the way a radio group promises; only the chosen
 * option is a tab stop.
 */
export function ThemeControl({ initialTheme }: ThemeControlProps) {
  const { client } = useRuntime();
  const mounted = useRef(true);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const [state, setState] = useState<ThemeSessionState>(() => ({
    view: { shown: initialTheme, saved: initialTheme },
    pending: false,
    error: null,
  }));
  const [session] = useState(() =>
    createThemeSession(initialTheme, {
      setTheme: (theme) => client.setTheme(theme),
      paint: (theme) => {
        if (!mounted.current) return;
        applyTheme(theme, document.documentElement);
        rememberTheme(theme);
      },
      onChange: (next) => {
        if (mounted.current) setState(next);
      },
    }),
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const next = themeIndexForKey(event.key, index);
    if (next === null) return;
    event.preventDefault();
    buttons.current[next]?.focus();
    session.choose(THEME_IDS[next]);
  }

  const { view, pending, error } = state;

  return (
    <div className="theme-control" aria-busy={pending}>
      <span className="theme-label" id="theme-label">
        Оформление
      </span>
      <div className="theme-options" role="radiogroup" aria-labelledby="theme-label">
        {THEME_IDS.map((theme, index) => {
          const palette = THEME_PALETTES[theme];
          const swatch = {
            "--swatch-paper": palette.paper,
            "--swatch-accent": palette.accent,
          } as CSSProperties;
          const checked = theme === view.shown;
          return (
            <button
              key={theme}
              ref={(node) => {
                buttons.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-theme-option={theme}
              className="theme-option"
              onClick={() => session.choose(theme)}
              onKeyDown={(event) => onKeyDown(event, index)}
              style={swatch}
            >
              <span className="theme-swatch" aria-hidden="true">
                <span className="theme-swatch-dot" />
              </span>
              {THEME_NAMES[theme]}
            </button>
          );
        })}
      </div>
      {error === null ? null : (
        <p className="theme-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
