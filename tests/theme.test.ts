import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  acceptTheme,
  applyTheme,
  cachedTheme,
  chooseTheme,
  createThemeSession,
  failTheme,
  initialThemeView,
  parseTheme,
  rememberTheme,
  THEME_ATTRIBUTE,
  THEME_CACHE_KEY,
  THEME_DEFAULT,
  THEME_IDS,
  THEME_PALETTES,
  THEME_SAVE_ERROR,
  themeIndexForKey,
  themePaper,
  THEME_KEY,
  type ThemeId,
  type ThemeSessionState,
} from "../lib/theme";

const CSS = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");

const TAG_COLORS = ["green", "ochre", "blue", "violet", "teal", "rose", "brown", "grey"] as const;

const REQUIRED_TOKENS = [
  "ink",
  "ink-soft",
  "muted",
  "line",
  "paper",
  "card",
  "accent",
  "accent-hover",
  "accent-soft",
  "vip",
  "vip-soft",
  "warn",
  "warn-soft",
  "on-accent",
  "on-vip",
  "on-warn",
  "on-muted",
  "shadow-rgb",
  "scrim",
];

function cssBlock(pattern: RegExp): string {
  const match = pattern.exec(CSS);
  if (match === null) throw new Error(`missing CSS block ${pattern}`);
  return match[1];
}

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    out[match[1]] = match[2].trim();
  }
  return out;
}

function rootTokens(): Record<string, string> {
  return tokens(cssBlock(/:root\s*\{([^}]*)\}/));
}

function themeTokens(id: ThemeId): Record<string, string> {
  if (id === "light") return rootTokens();
  return tokens(cssBlock(new RegExp(`\\[data-theme="${id}"\\]\\s*\\{([^}]*)\\}`)));
}

function tagTokens(id: ThemeId, color: string): Record<string, string> {
  const selector =
    id === "light"
      ? `\\[data-color="${color}"\\]`
      : `\\[data-theme="${id}"\\] \\[data-color="${color}"\\]`;
  return tokens(cssBlock(new RegExp(`${selector}\\s*\\{([^}]*)\\}`)));
}

function rgb(hex: string): [number, number, number] {
  let value = hex.replace("#", "");
  if (value.length === 3) value = [...value].map((c) => c + c).join("");
  return [0, 2, 4].map((index) => Number.parseInt(value.slice(index, index + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("theme ids and storage", () => {
  it("lists the light theme, three dark and three mid themes in order", () => {
    expect(THEME_IDS).toEqual([
      "light",
      "dark-paper",
      "graphite",
      "midnight",
      "twilight",
      "cocoa",
      "sea-mist",
    ]);
    expect(THEME_DEFAULT).toBe("light");
    expect(THEME_KEY).toBe("theme");
  });

  it("accepts only an id the app wrote", () => {
    for (const id of THEME_IDS) expect(parseTheme(id)).toBe(id);
    for (const value of [null, "", "dark", "LIGHT", " light", "sea mist", "unknown", "1"]) {
      expect(parseTheme(value)).toBeNull();
    }
  });

  it("writes and reads the startup cache under one key", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };
    rememberTheme("cocoa", storage as Storage);
    expect(store.get(THEME_CACHE_KEY)).toBe("cocoa");
    expect(cachedTheme(storage as Storage)).toBe("cocoa");

    store.set(THEME_CACHE_KEY, "garbage");
    expect(cachedTheme(storage as Storage)).toBeNull();
  });

  it("survives a storage that throws, like a locked-down browser", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(() => rememberTheme("midnight", broken as unknown as Storage)).not.toThrow();
    expect(cachedTheme(broken as unknown as Storage)).toBeNull();
  });
});

describe("applying a theme to the document", () => {
  it("writes the theme into the root's data-theme attribute", () => {
    const attributes: Record<string, string> = {};
    const root = {
      setAttribute: (name: string, value: string) => {
        attributes[name] = value;
      },
    } as unknown as HTMLElement;

    applyTheme("twilight", root);

    expect(THEME_ATTRIBUTE).toBe("data-theme");
    expect(attributes).toEqual({ "data-theme": "twilight" });
  });

  it("names the paper colour of every theme for the desktop window", () => {
    for (const id of THEME_IDS) {
      expect(themePaper(id)).toBe(THEME_PALETTES[id].paper);
    }
  });

  it("moves the radio choice with arrows, Home and End, wrapping at both ends", () => {
    expect(themeIndexForKey("ArrowDown", 0)).toBe(1);
    expect(themeIndexForKey("ArrowRight", 6)).toBe(0);
    expect(themeIndexForKey("ArrowUp", 0)).toBe(6);
    expect(themeIndexForKey("ArrowLeft", 4)).toBe(3);
    expect(themeIndexForKey("Home", 5)).toBe(0);
    expect(themeIndexForKey("End", 1)).toBe(6);
    for (const key of ["Enter", " ", "Tab", "Escape", "a"]) {
      expect(themeIndexForKey(key, 2)).toBeNull();
    }
  });
});

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("theme save queue", () => {
  it("repaints the shown theme after a confirmed save, undoing a reload that repainted the old one", async () => {
    const request = deferred<{ theme: ThemeId }>();
    const painted: ThemeId[] = [];
    const states: ThemeSessionState[] = [];
    const session = createThemeSession("light", {
      setTheme: () => request.promise,
      paint: (theme) => painted.push(theme),
      onChange: (state) => states.push(state),
    });

    session.choose("cocoa");
    expect(painted).toEqual(["cocoa"]);
    expect(session.state().pending).toBe(true);

    // A sidebar reload landed while the request was out and painted the old theme.
    painted.length = 0;
    request.resolve({ theme: "cocoa" });
    await flush();

    expect(painted).toEqual(["cocoa"]);
    expect(session.state()).toEqual({
      view: { shown: "cocoa", saved: "cocoa" },
      pending: false,
      error: null,
    });
    expect(states.at(-1)).toEqual(session.state());
  });

  it("keeps one queued pick and sends the newest after the request in flight", async () => {
    const requests: ThemeId[] = [];
    const pending: Array<ReturnType<typeof deferred<{ theme: ThemeId }>>> = [];
    const painted: ThemeId[] = [];
    const session = createThemeSession("light", {
      setTheme: (theme) => {
        requests.push(theme);
        const request = deferred<{ theme: ThemeId }>();
        pending.push(request);
        return request.promise;
      },
      paint: (theme) => painted.push(theme),
    });

    session.choose("cocoa");
    session.choose("midnight");
    session.choose("twilight");
    expect(requests).toEqual(["cocoa"]);
    expect(painted).toEqual(["cocoa", "midnight", "twilight"]);
    expect(session.state().view).toEqual({ shown: "twilight", saved: "light" });

    pending[0].resolve({ theme: "cocoa" });
    await flush();
    expect(requests).toEqual(["cocoa", "twilight"]);
    expect(painted.at(-1)).toBe("twilight");
    expect(session.state().pending).toBe(true);

    pending[1].resolve({ theme: "twilight" });
    await flush();
    expect(session.state()).toEqual({
      view: { shown: "twilight", saved: "twilight" },
      pending: false,
      error: null,
    });
  });

  it("goes back to the saved theme only after a queued newer pick is refused too", async () => {
    const requests: ThemeId[] = [];
    const pending: Array<ReturnType<typeof deferred<{ theme: ThemeId }>>> = [];
    const painted: ThemeId[] = [];
    const session = createThemeSession("light", {
      setTheme: (theme) => {
        requests.push(theme);
        const request = deferred<{ theme: ThemeId }>();
        pending.push(request);
        return request.promise;
      },
      paint: (theme) => painted.push(theme),
    });

    session.choose("cocoa");
    session.choose("sea-mist");
    pending[0].reject(new Error("boom"));
    await flush();

    expect(painted.at(-1)).toBe("sea-mist");
    expect(session.state()).toEqual({
      view: { shown: "sea-mist", saved: "light" },
      pending: true,
      error: null,
    });
    expect(requests).toEqual(["cocoa", "sea-mist"]);

    pending[1].reject(new Error("boom"));
    await flush();
    expect(painted.at(-1)).toBe("light");
    expect(session.state()).toEqual({
      view: { shown: "light", saved: "light" },
      pending: false,
      error: THEME_SAVE_ERROR,
    });
  });

  it("rolls back a lone refused choice with the Russian error", async () => {
    const request = deferred<{ theme: ThemeId }>();
    const painted: ThemeId[] = [];
    const session = createThemeSession("light", {
      setTheme: () => request.promise,
      paint: (theme) => painted.push(theme),
    });

    session.choose("sea-mist");
    request.reject(new Error("boom"));
    await flush();

    expect(painted).toEqual(["sea-mist", "light"]);
    expect(session.state()).toEqual({
      view: { shown: "light", saved: "light" },
      pending: false,
      error: THEME_SAVE_ERROR,
    });
  });

  it("sends the way back to the saved theme when picked while a request is in flight", async () => {
    const requests: ThemeId[] = [];
    const pending: Array<ReturnType<typeof deferred<{ theme: ThemeId }>>> = [];
    const session = createThemeSession("light", {
      setTheme: (theme) => {
        requests.push(theme);
        const request = deferred<{ theme: ThemeId }>();
        pending.push(request);
        return request.promise;
      },
      paint: () => {},
    });

    session.choose("cocoa");
    session.choose("light");
    expect(requests).toEqual(["cocoa"]);

    pending[0].resolve({ theme: "cocoa" });
    await flush();
    expect(requests).toEqual(["cocoa", "light"]);

    pending[1].resolve({ theme: "light" });
    await flush();
    expect(session.state()).toEqual({
      view: { shown: "light", saved: "light" },
      pending: false,
      error: null,
    });
  });

  it("ignores a press on the theme already on screen", () => {
    let requests = 0;
    let paints = 0;
    const session = createThemeSession("light", {
      setTheme: async () => {
        requests += 1;
        return { theme: "light" };
      },
      paint: () => {
        paints += 1;
      },
    });

    session.choose("light");
    expect(requests).toBe(0);
    expect(paints).toBe(0);
    expect(session.state().pending).toBe(false);
  });
});

describe("theme control state", () => {
  it("shows the saved theme at start", () => {
    expect(initialThemeView("light")).toEqual({ shown: "light", saved: "light" });
  });

  it("stores a new choice and skips a request that changes nothing", () => {
    const view = initialThemeView("light");
    expect(chooseTheme(view, "light")).toEqual({ view, store: null });

    const picked = chooseTheme(view, "cocoa");
    expect(picked.view).toEqual({ shown: "cocoa", saved: "light" });
    expect(picked.store).toBe("cocoa");
  });

  it("records the saved theme from the request, keeping a newer pick on screen", () => {
    let view = initialThemeView("light");
    view = chooseTheme(view, "cocoa").view;
    view = chooseTheme(view, "midnight").view;
    const accepted = acceptTheme(view, "cocoa");
    expect(accepted).toEqual({ shown: "midnight", saved: "cocoa" });
  });

  it("goes back to the saved theme on failure unless a newer choice is queued", () => {
    const picked = chooseTheme(initialThemeView("light"), "cocoa").view;
    expect(failTheme(picked, true)).toBeNull();
    expect(failTheme(picked, false)).toEqual({ shown: "light", saved: "light" });
  });
});

describe("theme palettes in globals.css", () => {
  it("keeps the light theme on the existing paper values", () => {
    const light = rootTokens();
    expect(light["paper"]).toBe("#fbf8f2");
    expect(light["card"]).toBe("#fffdf8");
    expect(light["ink"]).toBe("#1c1a17");
    expect(light["line"]).toBe("#ddd6c9");
    expect(light["accent"]).toBe("#2f6f4f");
    expect(light["accent-hover"]).toBe("#275c41");
    expect(light["vip"]).toBe("#a8631b");
    expect(light["warn"]).toBe("#9b2c2c");
    expect(light["on-accent"]).toBe("#fff");
    expect(light["on-vip"]).toBe("#fff");
    expect(light["on-warn"]).toBe("#fff");
    expect(light["on-muted"]).toBe("#fff");
    expect(light["shadow-rgb"]).toBe("28 26 23");
    expect(light["scrim"]).toBe("rgb(28 26 23 / 35%)");
    expect(cssBlock(/:root\s*\{([^}]*)\}/)).toContain("color-scheme: light;");
  });

  it("defines every token in every theme block and matches the swatch palette", () => {
    for (const id of THEME_IDS) {
      const block = themeTokens(id);
      for (const token of REQUIRED_TOKENS) {
        expect(block[token], `${id} defines --${token}`).toBeTruthy();
      }
      expect(THEME_PALETTES[id].paper).toBe(block["paper"]);
      expect(THEME_PALETTES[id].accent).toBe(block["accent"]);
      if (id !== "light") {
        const raw = cssBlock(new RegExp(`\\[data-theme="${id}"\\]\\s*\\{([^}]*)\\}`));
        expect(raw).toContain("color-scheme: dark;");
      }
    }
  });

  it("redeclares all eight tag tones in every dark or mid theme", () => {
    for (const id of THEME_IDS) {
      if (id === "light") continue;
      for (const color of TAG_COLORS) {
        const tag = tagTokens(id, color);
        expect(tag["tag-strong"], `${id} ${color} strong`).toMatch(/^#[0-9a-f]{6}$/);
        expect(tag["tag-soft"], `${id} ${color} soft`).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it("keeps every text and coloured control readable (WCAG AA, 4.5:1) in the six new themes", () => {
    const pairs: [string, string, string][] = [
      ["ink on paper", "ink", "paper"],
      ["ink on card", "ink", "card"],
      ["ink-soft on card", "ink-soft", "card"],
      ["muted on paper", "muted", "paper"],
      ["muted on card", "muted", "card"],
      ["accent on paper", "accent", "paper"],
      ["accent on card", "accent", "card"],
      ["accent on accent-soft", "accent", "accent-soft"],
      ["vip on paper", "vip", "paper"],
      ["vip on vip-soft", "vip", "vip-soft"],
      ["warn on paper", "warn", "paper"],
      ["warn on warn-soft", "warn", "warn-soft"],
      ["on-accent on accent", "on-accent", "accent"],
      ["on-accent on accent-hover", "on-accent", "accent-hover"],
      ["on-vip on vip", "on-vip", "vip"],
      ["on-warn on warn", "on-warn", "warn"],
      ["on-muted on muted", "on-muted", "muted"],
    ];

    for (const id of THEME_IDS) {
      if (id === "light") continue;
      const block = themeTokens(id);
      for (const [label, foreground, background] of pairs) {
        const ratio = contrast(block[foreground], block[background]);
        expect(ratio, `${id}: ${label} (${block[foreground]} on ${block[background]})`).toBeGreaterThanOrEqual(4.5);
      }
      for (const color of TAG_COLORS) {
        const tag = tagTokens(id, color);
        const strong = tag["tag-strong"];
        const soft = tag["tag-soft"];
        expect(
          contrast(strong, soft),
          `${id}: tag ${color} text on its soft chip (${strong} on ${soft})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(strong, block["card"]),
          `${id}: tag ${color} dot on card (${strong} on ${block["card"]})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(block["on-accent"], strong),
          `${id}: active tag ${color} ink on strong (${block["on-accent"]} on ${strong})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("leaves no hard-coded white text or light-only shadow on a themed surface", () => {
    expect(CSS).not.toMatch(/color:\s*#fff\b/);
    expect(CSS.match(/rgb\(28 26 23 \//g)).toHaveLength(1);
    expect(CSS).not.toMatch(/rgba\(28,\s*26,\s*23/);
  });

  it("restores the cached theme before the static bundle boots", () => {
    const html = readFileSync(join(process.cwd(), "web", "index.html"), "utf8");
    expect(html).toContain(THEME_CACHE_KEY);
    expect(html).toContain("data-theme");
    for (const id of THEME_IDS) expect(html).toContain(id);
  });

  it("paints the desktop window with the saved theme's paper", () => {
    const main = readFileSync(join(process.cwd(), "electron", "main.ts"), "utf8");
    expect(main).toContain("themePaper");
    expect(main).toContain("THEME_KEY");
    expect(main).not.toContain('backgroundColor: "#fbf8f2"');
  });
});
