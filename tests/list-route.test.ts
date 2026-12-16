import type Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GET as listRoute } from "../app/api/list/route";
import { closeDatabase, getDatabase } from "../lib/db";
import {
  createTag,
  setVacancyState,
  setVacancyTag,
  upsertVacancy,
} from "../lib/repository";
import { makeCard } from "./helpers/card";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let dir: string;
let db: Database.Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-list-route-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  db = getDatabase();
  upsertVacancy(
    db,
    makeCard({
      externalId: "15_1",
      title: "Первая",
      publishedAt: "2026-12-10T10:00:00.000Z",
    }),
    NOW,
  );
  upsertVacancy(
    db,
    makeCard({
      externalId: "15_2",
      title: "Вторая",
      publishedAt: "2026-12-09T10:00:00.000Z",
    }),
    NOW,
  );
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

function get(query: string): Promise<Response> {
  return listRoute(new Request(`http://localhost/api/list${query}`));
}

describe("GET /api/list", () => {
  it("answers one window with the tab's total", async () => {
    const response = await get("?tab=all&offset=0&limit=1");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      total: 2,
      items: [{ title: "Первая" }],
    });
  });

  it("walks past the first window and ends on an empty tail", async () => {
    const second = (await (await get("?tab=all&offset=1&limit=1")).json()) as {
      items: { title: string }[];
    };
    expect(second.items.map((row) => row.title)).toEqual(["Вторая"]);

    const tail = (await (await get("?tab=all&offset=5&limit=1")).json()) as {
      items: unknown[];
      total: number;
    };
    expect(tail).toEqual({ items: [], total: 2 });
  });

  it("falls back to the default tab and defaults a missing window", async () => {
    const answer = (await (await get("?tab=bogus")).json()) as { items: unknown[]; total: number };
    expect(answer.total).toBe(2);
    expect(answer.items).toHaveLength(2);
  });

  it("answers the unmarked tab when the address names no tab", async () => {
    const first = db.prepare("SELECT id FROM vacancies WHERE external_id = ?").get("15_1") as {
      id: number;
    };
    setVacancyState(db, first.id, { status: "favorite" });

    const answer = (await (await get("?offset=0&limit=60")).json()) as {
      items: { title: string }[];
      total: number;
    };
    expect(answer.items.map((row) => row.title)).toEqual(["Вторая"]);
    expect(answer.total).toBe(1);
  });

  it("clamps a large limit", async () => {
    const response = await get("?tab=all&limit=500");
    expect(response.status).toBe(200);
    expect(((await response.json()) as { items: unknown[] }).items).toHaveLength(2);
  });

  it("rejects junk offsets", async () => {
    for (const query of ["?offset=abc", "?offset=-1", "?offset=1.5", "?offset=10000000000000000000"]) {
      const response = await get(query);
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toContain("offset");
    }
  });

  it("rejects junk limits", async () => {
    for (const query of ["?limit=0", "?limit=abc", "?limit=-3"]) {
      const response = await get(query);
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toContain("limit");
    }
  });
});

describe("GET /api/list with a search", () => {
  it("filters one window by q and reports the number of matches", async () => {
    const answer = (await (await get("?tab=all&q=%D0%9F%D0%B5%D1%80%D0%B2%D0%B0%D1%8F")).json()) as {
      items: { title: string }[];
      total: number;
    };
    expect(answer.items.map((row) => row.title)).toEqual(["Первая"]);
    expect(answer.total).toBe(1);
  });

  it("returns an empty window when nothing matches", async () => {
    const answer = (await (await get("?tab=all&q=%D1%81%D0%B2%D0%B0%D1%80%D1%89%D0%B8%D0%BA")).json()) as {
      items: unknown[];
      total: number;
    };
    expect(answer).toEqual({ items: [], total: 0 });
  });

  it("keeps the tab predicate during a search", async () => {
    const first = db.prepare("SELECT id FROM vacancies WHERE external_id = ?").get("15_1") as {
      id: number;
    };
    setVacancyState(db, first.id, { status: "favorite" });

    const unmarked = (await (await get("?q=%D0%9F%D0%B5%D1%80%D0%B2%D0%B0%D1%8F")).json()) as {
      items: unknown[];
      total: number;
    };
    expect(unmarked).toEqual({ items: [], total: 0 });

    const all = (await (await get("?tab=all&q=%D0%9F%D0%B5%D1%80%D0%B2%D0%B0%D1%8F")).json()) as {
      items: unknown[];
      total: number;
    };
    expect(all.total).toBe(1);
  });
});

describe("GET /api/list with a tag filter", () => {
  it("pages the filtered rows and reports their number", async () => {
    const first = db.prepare("SELECT id FROM vacancies WHERE external_id = ?").get("15_1") as {
      id: number;
    };
    const tag = createTag(db, "Склад", "ochre");
    setVacancyTag(db, first.id, tag.id, true);

    const answer = (await (await get(`?tab=all&tags=${tag.id}&offset=0&limit=60`)).json()) as {
      items: { title: string; tags: { id: number }[] }[];
      total: number;
    };
    expect(answer.total).toBe(1);
    expect(answer.items.map((row) => row.title)).toEqual(["Первая"]);
    expect(answer.items[0].tags.map((row) => row.id)).toEqual([tag.id]);
  });

  it("ignores an id the dictionary does not hold", async () => {
    const answer = (await (await get("?tab=all&tags=999&offset=0&limit=60")).json()) as {
      items: unknown[];
      total: number;
    };
    expect(answer.total).toBe(2);
    expect(answer.items).toHaveLength(2);
  });

  it("rejects a junk window whether a filter is on or not", async () => {
    expect((await get("?tags=1&limit=0")).status).toBe(400);
    expect((await get("?tags=1&offset=abc")).status).toBe(400);
  });

  it("pages the untagged rows when the address asks for untagged mode", async () => {
    const first = db.prepare("SELECT id FROM vacancies WHERE external_id = ?").get("15_1") as {
      id: number;
    };
    const tag = createTag(db, "Склад", "ochre");
    setVacancyTag(db, first.id, tag.id, true);

    const answer = (await (await get("?tab=all&tagsMode=untagged&offset=0&limit=60")).json()) as {
      items: { title: string; tags: unknown[] }[];
      total: number;
    };
    expect(answer.total).toBe(1);
    expect(answer.items.map((row) => row.title)).toEqual(["Вторая"]);
    expect(answer.items[0].tags).toEqual([]);
  });
});
