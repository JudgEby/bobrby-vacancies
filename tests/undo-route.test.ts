import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { POST as postState } from "../app/api/state/route";
import { POST } from "../app/api/undo/route";
import { closeDatabase, getDatabase } from "../lib/db";
import { readRecentActions } from "../lib/action-log";
import { createTag, listTags, upsertVacancy } from "../lib/repository";
import { applyTagCommand } from "../lib/tag-commands";
import { getRepositories } from "../lib/repositories";
import { makeCard } from "./helpers/card";

let dir: string;
let id: number;

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/undo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function mark(status: string): Promise<Response> {
  return postState(
    new Request("http://localhost/api/state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "status", id, status }),
    }),
  );
}

function statusOf(): unknown {
  return getDatabase()
    .prepare("SELECT status FROM vacancy_state WHERE vacancy_id = ?")
    .get(id);
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-undo-"));
  process.env.BOBRBY_DB_PATH = join(dir, "app.db");
  closeDatabase();
  id = upsertVacancy(getDatabase(), makeCard()).id;
  await mark("responded");
});

afterEach(() => {
  closeDatabase();
  delete process.env.BOBRBY_DB_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe("POST /api/undo", () => {
  it("undoes the chip and answers ok", async () => {
    const chip = readRecentActions(getDatabase())[0];
    const response = await post({ id: chip.id });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(statusOf()).toEqual({ status: "none" });
    expect(readRecentActions(getDatabase())).toHaveLength(0);
  });

  it("answers 404 for a chip that is already gone", async () => {
    const chip = readRecentActions(getDatabase())[0];
    await post({ id: chip.id });

    expect((await post({ id: chip.id })).status).toBe(404);
  });

  it("rejects a body that is not exactly an id", async () => {
    expect((await post({ id: 1, extra: true })).status).toBe(400);
    expect((await post({ id: "1" })).status).toBe(400);
    expect((await post({ id: 1.5 })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it("answers 400 for malformed JSON", async () => {
    const response = await POST(new Request("http://localhost/api/undo", { method: "POST", body: "{" }));
    expect(response.status).toBe(400);
    expect(readRecentActions(getDatabase())).toHaveLength(1);
  });
});

describe("POST /api/undo with a deleted tag", () => {
  it("answers 409 when the tag's name came back", async () => {
    const tag = createTag(getDatabase(), "Доставка", "green");
    await applyTagCommand(getRepositories(), { action: "delete", id: tag.id });
    createTag(getDatabase(), "доставка", "blue");

    const chips = readRecentActions(getDatabase());
    const deleted = chips.find((chip) => chip.action === "tag-delete")!;
    const response = await post({ id: deleted.id });

    expect(response.status).toBe(409);
    expect(readRecentActions(getDatabase()).some((chip) => chip.id === deleted.id)).toBe(true);
  });

  it("brings the tag back and reports success", async () => {
    const tag = createTag(getDatabase(), "Доставка", "green");
    await applyTagCommand(getRepositories(), { action: "delete", id: tag.id });

    const response = await post({ id: readRecentActions(getDatabase())[0].id });
    expect(response.status).toBe(200);
    expect(listTags(getDatabase()).map((entry) => entry.name)).toEqual(["Доставка"]);
  });
});
