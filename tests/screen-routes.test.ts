import type Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GET as detailRoute } from "../app/api/screen/detail/route";
import { GET as listRoute } from "../app/api/screen/list/route";
import { GET as sidebarRoute } from "../app/api/screen/sidebar/route";
import type { DetailPageState } from "@/core/use-cases/detail-page";
import type { ListPageState } from "@/core/use-cases/list-page";
import type { SidebarState } from "@/core/use-cases/sidebar";
import { closeDatabase, getDatabase } from "../lib/db";
import { recordAction } from "../lib/action-log";
import { createTag, setVacancyState, setVacancyTag, upsertVacancy } from "../lib/repository";
import { setSetting } from "../lib/settings";
import { makeCard } from "./helpers/card";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let dir: string;
let db: Database.Database;
let payableId: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-screen-routes-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  db = getDatabase();
  payableId = upsertVacancy(
    db,
    makeCard({ externalId: "15_1", title: "Грузчик", company: "ООО Тест" }),
    NOW,
  ).id;
  upsertVacancy(
    db,
    makeCard({ externalId: "15_2", title: "Продавец", company: "ООО Другое" }),
    NOW,
  );
  const tag = createTag(db, "Срочно", "green", NOW);
  setVacancyTag(db, payableId, tag.id, true, NOW);
  setVacancyState(db, payableId, { status: "responded", note: "Позвонил" }, NOW);
  recordAction(
    db,
    { action: "status", vacancyId: payableId, prev: "none", next: "responded" },
    NOW,
  );
  setSetting(db, "auto-sync-enabled", "0", NOW);
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

function get(handler: (request: Request) => Promise<Response>, url: string): Promise<Response> {
  return handler(new Request(`http://localhost${url}`));
}

describe("GET /api/screen/list", () => {
  it("answers the whole list page model with a timestamp", async () => {
    const response = await get(listRoute, "/api/screen/list?tab=all&q=%D0%93%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const answer = (await response.json()) as { model: ListPageState; now: string };
    expect(Number.isFinite(Date.parse(answer.now))).toBe(true);
    expect(answer.model.tab).toBe("all");
    expect(answer.model.query).toBe("Грузчик");
    expect(answer.model.matchCount).toBe(1);
    expect(answer.model.vacancies.map((row) => row.title)).toEqual(["Грузчик"]);
    expect(answer.model.tabs.find((entry) => entry.tab === "all")?.count).toBe(2);
    expect(answer.model.tabs.find((entry) => entry.tab === "responded")?.count).toBe(1);
    expect(answer.model.filter).toEqual({ ids: [], mode: "all" });
  });

  it("carries a tag filter, the shown depth and the undo chips", async () => {
    const tag = createTag(db, "Вторая", "ochre", NOW);
    setVacancyTag(db, payableId, tag.id, false, NOW);
    const response = await get(listRoute, "/api/screen/list?tab=responded&tags=2&tagsMode=any&shown=120");
    const answer = (await response.json()) as { model: ListPageState };
    expect(answer.model.filter).toEqual({ ids: [2], mode: "any" });
    expect(answer.model.recentActions).toHaveLength(1);
    expect(answer.model.vacancies).toHaveLength(0);
  });

  it("falls back to the default tab for junk input", async () => {
    const answer = (await (await get(listRoute, "/api/screen/list?tab=bogus")).json()) as {
      model: ListPageState;
    };
    expect(answer.model.tab).toBe("unmarked");
  });
});

describe("GET /api/screen/sidebar", () => {
  it("answers the sidebar model with a timestamp", async () => {
    setSetting(db, "text-scale-percent", "120", NOW);
    const response = await get(sidebarRoute, "/api/screen/sidebar");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const answer = (await response.json()) as { model: SidebarState; now: string };
    expect(Number.isFinite(Date.parse(answer.now))).toBe(true);
    expect(answer.model.total).toBe(2);
    expect(answer.model.textScalePercent).toBe(120);
    expect(answer.model.tags.map((tag) => tag.name)).toEqual(["Срочно"]);
    expect(answer.model.sync.autoSyncEnabled).toBe(false);
  });
});

describe("GET /api/screen/detail", () => {
  it("answers one vacancy with its contacts and a timestamp", async () => {
    const response = await get(detailRoute, `/api/screen/detail?id=${payableId}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const answer = (await response.json()) as { model: DetailPageState; now: string };
    expect(Number.isFinite(Date.parse(answer.now))).toBe(true);
    expect(answer.model.vacancy.title).toBe("Грузчик");
    expect(answer.model.vacancy.note).toBe("Позвонил");
    expect(Array.isArray(answer.model.contacts)).toBe(true);
  });

  it("answers 404 for a missing or malformed id", async () => {
    for (const query of ["?id=999999", "?id=abc", "?id=", ""]) {
      const response = await get(detailRoute, `/api/screen/detail${query}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "vacancy not found" });
    }
  });
});
