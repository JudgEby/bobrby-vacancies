import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  decodeWindowState,
  loadWindowState,
  MIN_HEIGHT,
  MIN_WIDTH,
  resolveWindowPlacement,
  saveWindowState,
  type Monitor,
  type SavedWindowState,
} from "../electron/window-state";

const PRIMARY: Monitor = { x: 0, y: 0, width: 1920, height: 1080 };
const SECOND: Monitor = { x: 1920, y: 0, width: 1600, height: 900 };

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-window-state-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("decodeWindowState", () => {
  it("accepts a complete state with its maximized flag", () => {
    const saved = { x: -120, y: 40, width: 1000, height: 700, isMaximized: true };
    expect(decodeWindowState(saved)).toEqual(saved);
  });

  it("rejects anything that is not a complete state", () => {
    const good = { x: 10, y: 20, width: 1000, height: 700, isMaximized: false };
    for (const bad of [
      null,
      undefined,
      "text",
      42,
      [],
      {},
      { ...good, isMaximized: undefined },
      { ...good, isMaximized: "yes" },
      { ...good, width: "1000" },
      { ...good, x: Number.NaN },
      { ...good, y: Number.POSITIVE_INFINITY },
      { ...good, width: 0 },
      { ...good, height: -10 },
      { x: 10, y: 20, width: 1000, height: 700 },
    ]) {
      expect(decodeWindowState(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("resolveWindowPlacement", () => {
  it("centres the default window on the primary monitor when nothing was saved", () => {
    expect(resolveWindowPlacement(null, [PRIMARY])).toEqual({
      x: (1920 - DEFAULT_WIDTH) / 2,
      y: (1080 - DEFAULT_HEIGHT) / 2,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: false,
    });
  });

  it("keeps a saved window exactly where it was, maximized included", () => {
    const saved: SavedWindowState = { x: 40, y: 30, width: 1000, height: 700, isMaximized: true };
    expect(resolveWindowPlacement(saved, [PRIMARY])).toEqual(saved);
  });

  it("grows a window smaller than the allowed minimum back to the minimum where it stood", () => {
    const saved: SavedWindowState = { x: 0, y: 0, width: 200, height: 150, isMaximized: false };
    expect(resolveWindowPlacement(saved, [PRIMARY])).toEqual({
      x: 0,
      y: 0,
      width: MIN_WIDTH,
      height: MIN_HEIGHT,
      isMaximized: false,
    });
  });

  it("shrinks a window larger than its monitor to fill the work area", () => {
    const saved: SavedWindowState = { x: -100, y: -100, width: 3000, height: 2000, isMaximized: false };
    expect(resolveWindowPlacement(saved, [PRIMARY])).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      isMaximized: false,
    });
  });

  it("centres on the primary monitor a window whose monitor is gone", () => {
    const saved: SavedWindowState = { x: 3000, y: 200, width: 1000, height: 700, isMaximized: true };
    expect(resolveWindowPlacement(saved, [PRIMARY])).toEqual({
      x: (1920 - 1000) / 2,
      y: (1080 - 700) / 2,
      width: 1000,
      height: 700,
      isMaximized: true,
    });
  });

  it("centres a window that would show only a thin sliver of the screen", () => {
    const saved: SavedWindowState = { x: -950, y: 100, width: 1000, height: 700, isMaximized: false };
    expect(resolveWindowPlacement(saved, [PRIMARY])).toEqual({
      x: (1920 - 1000) / 2,
      y: (1080 - 700) / 2,
      width: 1000,
      height: 700,
      isMaximized: false,
    });
  });

  it("keeps a window on the second monitor where the owner left it", () => {
    const saved: SavedWindowState = { x: 2000, y: 50, width: 1000, height: 700, isMaximized: false };
    expect(resolveWindowPlacement(saved, [PRIMARY, SECOND])).toEqual(saved);
  });

  it("pulls a straddling window onto the monitor it overlaps most", () => {
    const saved: SavedWindowState = { x: 1800, y: 50, width: 1000, height: 700, isMaximized: false };
    expect(resolveWindowPlacement(saved, [PRIMARY, SECOND])).toEqual({
      x: 1920,
      y: 50,
      width: 1000,
      height: 700,
      isMaximized: false,
    });
  });

  it("falls back to the default window when no monitor is reported", () => {
    const saved: SavedWindowState = { x: 3000, y: 200, width: 1000, height: 700, isMaximized: true };
    expect(resolveWindowPlacement(saved, [])).toEqual({
      x: 0,
      y: 0,
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: true,
    });
  });
});

describe("window state file", () => {
  it("round-trips a state through the file", () => {
    const file = join(tempDir(), "window.json");
    const state: SavedWindowState = { x: 15, y: 25, width: 1100, height: 760, isMaximized: true };

    saveWindowState(file, state);

    expect(loadWindowState(file)).toEqual(state);
  });

  it("returns null for a missing or damaged file instead of failing the start", () => {
    const dir = tempDir();
    expect(loadWindowState(join(dir, "missing.json"))).toBeNull();

    const broken = join(dir, "window.json");
    writeFileSync(broken, "{ not json", "utf8");
    expect(loadWindowState(broken)).toBeNull();

    writeFileSync(broken, JSON.stringify({ width: 1000 }), "utf8");
    expect(loadWindowState(broken)).toBeNull();
  });

  it("stays silent when the file cannot be written", () => {
    const dir = tempDir();
    expect(() =>
      saveWindowState(join(dir, "missing-folder", "window.json"), {
        x: 0,
        y: 0,
        width: 1000,
        height: 700,
        isMaximized: false,
      }),
    ).not.toThrow();
    expect(() =>
      saveWindowState(dir, { x: 0, y: 0, width: 1000, height: 700, isMaximized: false }),
    ).not.toThrow();
  });
});
