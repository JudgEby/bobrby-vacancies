import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runSync } from "../lib/sync";
import { getLastSyncRun } from "../lib/sync-runs";
import { createTestDatabase, type TestDatabase } from "./helpers/database";
import { startSiteServer, type SiteServer } from "./helpers/site-server";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const noDelay = async (): Promise<void> => {};

let test: TestDatabase;
let db: Database.Database;
let server: SiteServer | null = null;

beforeEach(() => {
  test = createTestDatabase();
  db = test.db;
});

afterEach(async () => {
  await server?.close();
  server = null;
  test.close();
});

function countVacancies(): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM vacancies").get() as { n: number }).n;
}

describe("runSync: a complete pass", () => {
  it("crawls every page and stores each vacancy once", async () => {
    server = await startSiteServer();
    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, now: () => NOW });

    expect(result.status).toBe("ok");
    expect(result.error).toBeNull();
    expect(result.pagesTotal).toBe(19);
    expect(result.pagesDone).toBe(19);
    expect(result.found).toBe(949);
    expect(result.inserted).toBe(949);
    expect(countVacancies()).toBe(949);
    expect(server.requests).toHaveLength(19);
    expect(getLastSyncRun(db)?.status).toBe("ok");
  });

  it("updates instead of duplicating on a second run", async () => {
    server = await startSiteServer();
    await runSync(db, { baseUrl: server.url, sleep: noDelay, now: () => NOW });
    const second = await runSync(db, { baseUrl: server.url, sleep: noDelay, now: () => NOW });

    expect(second.status).toBe("ok");
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(949);
    expect(countVacancies()).toBe(949);
  });
});
