import type Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import RootLayout from "../app/layout";
import { closeDatabase, getDatabase } from "../lib/db";
import { setSetting, setTextScalePercent } from "../lib/settings";

let dir: string;
let db: Database.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-layout-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  db = getDatabase();
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

async function renderShell(): Promise<string> {
  const tree = await RootLayout({ children: "page" });
  return renderToStaticMarkup(tree);
}

describe("RootLayout", () => {
  it("scales the page from the saved text size", async () => {
    setTextScalePercent(db, 120);
    expect(await renderShell()).toContain("--text-scale:1.2");
  });

  it("keeps the default size when nothing was ever saved", async () => {
    expect(await renderShell()).toContain("--text-scale:1");
  });

  it("ignores a stored value the slider could not have written", async () => {
    setSetting(db, "text-scale-percent", "107");
    expect(await renderShell()).toContain("--text-scale:1");
  });

  it("draws the saved theme on the root element from the first byte", async () => {
    expect(await renderShell()).toContain('data-theme="light"');

    setSetting(db, "theme", "midnight");
    expect(await renderShell()).toContain('data-theme="midnight"');
  });

  it("falls back to the light theme when the stored one is unknown", async () => {
    setSetting(db, "theme", "neon");
    expect(await renderShell()).toContain('data-theme="light"');
  });

  it("wraps every page in the frame with the sidebar next to it", async () => {
    const html = await renderShell();

    expect(html).toContain('class="frame"');
    expect(html).toContain('class="sidebar"');
    expect(html).toContain("Вакансии Бобруйска");
    expect(html).toContain("локальный трекер · 0 вакансий в базе");
    expect(html).toContain("Настройки");
  });
});
