import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(__dirname, "..", "electron", "preload.ts"), "utf8");

describe("Electron preload bridge", () => {
  it("exposes the updater bridge and the app IPC bridge under separate globals", () => {
    expect(SOURCE).toContain('contextBridge.exposeInMainWorld("bobrbyUpdater", api)');
    expect(SOURCE).toContain("bobrbyApp");
    expect(SOURCE).toContain("app:invoke");
    expect(SOURCE).toContain('ipcRenderer.invoke("app:invoke"');
  });

  it("exposes only bridge objects, never ipcRenderer itself", () => {
    expect(SOURCE).not.toMatch(/exposeInMainWorld\(\s*["']ipcRenderer/);
    expect(SOURCE).not.toMatch(/contextBridge\.exposeInMainWorld\([^)]*ipcRenderer/);
  });
});
