import { readFileSync, writeFileSync } from "node:fs";

/**
 * Remembering where the desktop window was left: its size, position and whether
 * it was maximized, in `window.json` inside the app's data folder.
 *
 * Pure on purpose — no Electron import and no screen calls here, so the
 * placement rules run in the node test environment against made-up monitors.
 * `electron/main.ts` reads the monitor work areas and turns the answer into
 * BrowserWindow options.
 */
export interface Monitor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SavedWindowState {
  x: number;
  y: number;
  width: number;
  height: number;
  isMaximized: boolean;
}

export interface WindowPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  isMaximized: boolean;
}

export const DEFAULT_WIDTH = 1180;
export const DEFAULT_HEIGHT = 820;
export const MIN_WIDTH = 900;
export const MIN_HEIGHT = 600;

/**
 * How much of the window must be on a monitor for its saved place to count.
 * A window showing only a thin sliver would look lost, so it is centred instead.
 */
const MIN_VISIBLE_WIDTH = 120;
const MIN_VISIBLE_HEIGHT = 60;

/** Accepts only a complete, finite state; anything else means "nothing saved". */
export function decodeWindowState(value: unknown): SavedWindowState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const { x, y, width, height, isMaximized } = record;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    typeof isMaximized !== "boolean"
  ) {
    return null;
  }
  return { x, y, width, height, isMaximized };
}

export function loadWindowState(file: string): SavedWindowState | null {
  try {
    return decodeWindowState(JSON.parse(readFileSync(file, "utf8")) as unknown);
  } catch {
    return null;
  }
}

export function saveWindowState(file: string, state: SavedWindowState): void {
  try {
    writeFileSync(file, JSON.stringify(state), "utf8");
  } catch {
    // A read-only or moved folder must never stop the window from closing.
  }
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function overlap(first: SavedWindowState, monitor: Monitor): { width: number; height: number } {
  const width =
    Math.min(first.x + first.width, monitor.x + monitor.width) - Math.max(first.x, monitor.x);
  const height =
    Math.min(first.y + first.height, monitor.y + monitor.height) - Math.max(first.y, monitor.y);
  return { width: Math.max(0, width), height: Math.max(0, height) };
}

/**
 * The monitor a saved window shows enough of. The work area (the screen minus
 * the taskbar) is what counts, so the title bar never ends up behind it.
 */
function monitorFor(saved: SavedWindowState, monitors: readonly Monitor[]): Monitor | null {
  let chosen: Monitor | null = null;
  let bestArea = 0;
  for (const monitor of monitors) {
    const part = overlap(saved, monitor);
    if (part.width < MIN_VISIBLE_WIDTH || part.height < MIN_VISIBLE_HEIGHT) continue;
    const area = part.width * part.height;
    if (area > bestArea) {
      bestArea = area;
      chosen = monitor;
    }
  }
  return chosen;
}

function centered(monitor: Monitor, width: number, height: number, isMaximized: boolean): WindowPlacement {
  return {
    x: monitor.x + Math.max(0, Math.floor((monitor.width - width) / 2)),
    y: monitor.y + Math.max(0, Math.floor((monitor.height - height) / 2)),
    width,
    height,
    isMaximized,
  };
}

/**
 * Where the window should open. A saved place that still lands on a monitor is
 * kept — pulled fully onto it when the window straddles monitors or no longer
 * fits — and anything lost (a disconnected monitor, a corrupted file) falls back
 * to a centred default window on the primary monitor.
 */
export function resolveWindowPlacement(
  saved: SavedWindowState | null,
  monitors: readonly Monitor[],
): WindowPlacement {
  const primary = monitors[0];
  if (primary === undefined) {
    return {
      x: 0,
      y: 0,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: saved?.isMaximized ?? false,
    };
  }

  if (saved === null) {
    return centered(
      primary,
      clamp(DEFAULT_WIDTH, MIN_WIDTH, Math.max(MIN_WIDTH, primary.width)),
      clamp(DEFAULT_HEIGHT, MIN_HEIGHT, Math.max(MIN_HEIGHT, primary.height)),
      false,
    );
  }

  // A saved window whose monitor is gone keeps its size and maximized flag,
  // centred on the primary monitor; only a missing or damaged save uses the
  // default 1180×820.
  const target = monitorFor(saved, monitors);
  if (target === null) {
    return centered(
      primary,
      clamp(saved.width, MIN_WIDTH, Math.max(MIN_WIDTH, primary.width)),
      clamp(saved.height, MIN_HEIGHT, Math.max(MIN_HEIGHT, primary.height)),
      saved.isMaximized,
    );
  }

  const width = clamp(saved.width, MIN_WIDTH, Math.max(MIN_WIDTH, target.width));
  const height = clamp(saved.height, MIN_HEIGHT, Math.max(MIN_HEIGHT, target.height));
  return {
    x: clamp(saved.x, target.x, target.x + Math.max(0, target.width - width)),
    y: clamp(saved.y, target.y, target.y + Math.max(0, target.height - height)),
    width,
    height,
    isMaximized: saved.isMaximized,
  };
}
