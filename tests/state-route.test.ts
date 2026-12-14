import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { POST } from "../app/api/state/route";
import { closeDatabase, getDatabase } from "../lib/db";
import { createTag, upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";

let dir: string;
let id: number;
let bareId: number;

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function readState(): unknown {
  return getDatabase()
    .prepare("SELECT status, note FROM vacancy_state WHERE vacancy_id = ?")
    .get(id);
}

function employerRows(): unknown {
  return getDatabase().prepare("SELECT COUNT(*) AS c FROM employer_hidden").get();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-state-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  const db = getDatabase();
  id = upsertVacancy(db, makeCard()).id;
  bareId = upsertVacancy(db, makeCard({ externalId: "15_2", unp: null })).id;
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("POST /api/state", () => {
  it("sets a status and answers ok", async () => {
    const response = await post({ action: "status", id, status: "responded" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(readState()).toEqual({ status: "responded", note: null });
  });

  it("saves a note and hides an employer", async () => {
    expect((await post({ action: "note", id, note: "позвонить" })).status).toBe(200);
    expect(readState()).toEqual({ status: "none", note: "позвонить" });
    expect((await post({ action: "hide-employer", id })).status).toBe(200);
    expect(employerRows()).toEqual({ c: 1 });
    expect((await post({ action: "unhide-employer", unp: "100000000" })).status).toBe(200);
    expect(employerRows()).toEqual({ c: 0 });
  });

  it("rejects an invalid body with 400 and changes nothing", async () => {
    const response = await post({ action: "status", id, status: "favorite", extra: true });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBeTypeOf("string");
    expect(readState()).toBeUndefined();
  });

  it("answers 400 for an action named after an Object.prototype member", async () => {
    expect((await post({ action: "toString", id })).status).toBe(400);
    expect((await post({ action: "constructor", id })).status).toBe(400);
  });

  it("answers 400 for malformed JSON", async () => {
    const response = await POST(
      new Request("http://localhost/api/state", { method: "POST", body: "{" }),
    );
    expect(response.status).toBe(400);
  });

  it("answers 404 for an unknown vacancy", async () => {
    expect((await post({ action: "note", id: 9999, note: "нет" })).status).toBe(404);
  });

  it("answers 409 for an employer hide without UNP and writes nothing", async () => {
    expect((await post({ action: "hide-employer", id: bareId })).status).toBe(409);
    expect(employerRows()).toEqual({ c: 0 });
  });

  it("marks a batch in one request", async () => {
    const response = await post({ action: "status-many", ids: [id, bareId], status: "favorite" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(
      getDatabase()
        .prepare("SELECT COUNT(*) AS c FROM vacancy_state WHERE status = 'favorite'")
        .get(),
    ).toEqual({ c: 2 });
  });

  it("answers 404 and writes nothing when one id of a batch is unknown", async () => {
    expect((await post({ action: "status-many", ids: [id, 9999], status: "favorite" })).status).toBe(
      404,
    );
    expect(readState()).toBeUndefined();
  });
});

describe("POST /api/state with tags", () => {
  it("attaches a tag and reports success", async () => {
    const tag = createTag(getDatabase(), "Доставка", "green");
    const response = await post({ action: "tag-add", id, tagId: tag.id });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(
      getDatabase().prepare("SELECT COUNT(*) AS c FROM vacancy_tags WHERE vacancy_id = ?").get(id),
    ).toEqual({ c: 1 });
  });

  it("answers 404 for a tag the dictionary does not hold", async () => {
    const response = await post({ action: "tag-add", id, tagId: 999 });
    expect(response.status).toBe(404);
  });

  it("answers 404 for an unknown vacancy", async () => {
    const tag = createTag(getDatabase(), "Склад", "ochre");
    expect((await post({ action: "tag-add", id: 9999, tagId: tag.id })).status).toBe(404);
    expect((await post({ action: "tag-remove", id: 9999, tagId: tag.id })).status).toBe(404);
  });

  it("answers 400 for a body with the wrong keys", async () => {
    expect((await post({ action: "tag-add", id })).status).toBe(400);
    expect((await post({ action: "tag-add", id, tagId: "3" })).status).toBe(400);
  });
});
