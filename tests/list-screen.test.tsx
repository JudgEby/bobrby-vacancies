import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import HomePage from "../app/page";
import { closeDatabase, getDatabase } from "../lib/db";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-list-screen-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  getDatabase();
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("HomePage", () => {
  it("keeps a top-level heading the sidebar's link cannot carry", async () => {
    const tree = await HomePage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(tree);

    expect(html).toMatch(/<h1[^>]*class="sr-only"[^>]*>Вакансии Бобруйска<\/h1>/);
    expect(html).toContain("Здесь пока пусто");
  });
});
