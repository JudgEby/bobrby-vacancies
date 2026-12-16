import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  useRouter: () => ({ refresh: () => {} }),
}));

import VacancyPage from "../app/vacancy/[id]/page";
import { closeDatabase, getDatabase } from "../lib/db";
import { upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";

let dir: string;
let id: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-vacancy-page-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  const db = getDatabase();
  id = upsertVacancy(db, makeCard({ externalId: "15_1", title: "Грузчик" })).id;
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

function render(searchParams: Record<string, string>): Promise<string> {
  return VacancyPage({
    params: Promise.resolve({ id: String(id) }),
    searchParams: Promise.resolve(searchParams),
  }).then((tree) => renderToStaticMarkup(tree));
}

describe("VacancyPage back link", () => {
  it("returns to the tab the card was opened from", async () => {
    expect(await render({ from: "all" })).toContain('href="/?tab=all"');
  });

  it("returns to the same search on the same tab", async () => {
    const html = await render({ from: "all", q: "грузчик" });
    expect(html).toContain(
      'href="/?tab=all&amp;q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA"',
    );
  });

  it("ignores a blank search word", async () => {
    expect(await render({ from: "all", q: "   " })).toContain('href="/?tab=all"');
  });

  it("returns to the same untagged filter on the same tab", async () => {
    expect(await render({ from: "all", tagsMode: "untagged" })).toContain(
      'href="/?tab=all&amp;tagsMode=untagged"',
    );
  });
});
