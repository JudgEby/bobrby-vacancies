import type Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GET, POST } from "../app/api/tags/route";
import { closeDatabase, getDatabase } from "../lib/db";
import { createTag, listTags, upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";

let dir: string;
let db: Database.Database;

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/tags", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-tags-route-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  db = getDatabase();
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("GET /api/tags", () => {
  it("answers the dictionary with counts", async () => {
    const tag = createTag(db, "Склад", "ochre");
    const response = await GET();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ tags: [{ ...tag, count: 0 }] });
  });

  it("answers an empty dictionary before the first tag", async () => {
    expect(await (await GET()).json()).toEqual({ tags: [] });
  });
});

describe("POST /api/tags", () => {
  it("answers 201 with the created tag", async () => {
    const response = await post({ action: "create", name: " Доставка ", color: "green" });
    expect(response.status).toBe(201);
    const answer = (await response.json()) as { tag: { name: string; color: string } };
    expect(answer.tag).toMatchObject({ name: "Доставка", color: "green" });
    expect(listTags(db).map((tag) => tag.name)).toEqual(["Доставка"]);
  });

  it("puts a tag created from a card onto that card", async () => {
    const vacancy = upsertVacancy(db, makeCard(), new Date()).id;
    const response = await post({
      action: "create",
      name: "Срочно",
      color: "rose",
      vacancyId: vacancy,
    });
    expect(response.status).toBe(201);
    expect(listTags(db)[0].count).toBe(1);
  });

  it("answers 200 with an updated tag", async () => {
    const tag = createTag(db, "Склад", "ochre");
    const response = await post({ action: "update", id: tag.id, name: "Склад", color: "teal" });
    expect(response.status).toBe(200);
    expect((await response.json()) as unknown).toMatchObject({ tag: { color: "teal" } });
  });

  it("answers 409 for a duplicate name", async () => {
    createTag(db, "Доставка", "green");
    const response = await post({ action: "create", name: "доставка", color: "blue" });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toBe("Такой тэг уже есть");
  });

  it("answers 400 for a broken body", async () => {
    expect((await post({ action: "create", name: "", color: "green" })).status).toBe(400);
    expect((await post({ action: "create", name: "Склад", color: "green", extra: 1 })).status).toBe(
      400,
    );
    expect((await post({ action: "bogus" })).status).toBe(400);
  });

  it("answers 404 for an unknown id", async () => {
    const response = await post({ action: "update", id: 999, name: "Склад", color: "blue" });
    expect(response.status).toBe(404);
  });
});
