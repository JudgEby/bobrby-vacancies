import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { upsertVacancy } from "../lib/repository";
import { runSync } from "../lib/sync";
import { getCurrentSyncRun, getLastSyncRun, startSyncRun } from "../lib/sync-runs";
import { makeCard } from "./helpers/card";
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
    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("ok");
    expect(result.error).toBeNull();
    expect(result.pagesTotal).toBe(19);
    expect(result.pagesDone).toBe(19);
    expect(result.found).toBe(949);
    expect(result.inserted).toBe(949);
    expect(countVacancies()).toBe(949);
    expect(server.requests).toHaveLength(19);
    expect(getLastSyncRun(db)?.status).toBe("ok");
  }, 20_000);

  it("updates instead of duplicating on a second run", async () => {
    server = await startSiteServer();
    await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });
    const second = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(second.status).toBe("ok");
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(949);
    expect(countVacancies()).toBe(949);
  }, 20_000);
});

describe("runSync: a lost page", () => {
  it("finishes partial and archives nothing", async () => {
    server = await startSiteServer({ failures: { 7: Infinity } });
    upsertVacancy(
      db,
      makeCard({ externalId: "15_999999" }),
      new Date(NOW.getTime() - 3 * 24 * 60 * 60 * 1000),
    );

    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("partial");
    expect(result.pagesDone).toBe(18);
    expect(result.found).toBe(899);
    expect(result.error).toContain("page 7");
    expect(result.archived).toBe(0);
    expect(countVacancies()).toBe(900);
    const kept = db
      .prepare("SELECT removed_at FROM vacancies WHERE external_id = '15_999999'")
      .get() as { removed_at: string | null };
    expect(kept.removed_at).toBeNull();
    expect(getLastSyncRun(db)?.status).toBe("partial");
  });
});

describe("runSync: retries", () => {
  it("retries a failing page and still finishes ok", async () => {
    server = await startSiteServer({ failures: { 3: 2 } });
    const delays: number[] = [];

    const result = await runSync(db, {
      baseUrl: server.url,
      sleep: async (ms) => {
        delays.push(ms);
      },
      skipOcr: true,
      now: () => NOW,
    });

    expect(result.status).toBe("ok");
    expect(result.found).toBe(949);
    expect(server.requests.filter((request) => request.page === 3)).toHaveLength(3);
    expect(delays).toContain(2000);
    expect(delays).toContain(5000);
  });

  it("gives up on a page after the third retry", async () => {
    server = await startSiteServer({ failures: { 3: Infinity } });

    await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(server.requests.filter((request) => request.page === 3)).toHaveLength(4);
  });
});

describe("runSync: coverage", () => {
  it("refuses to archive when the crawl covered less than 90% of the counter", async () => {
    server = await startSiteServer({ totalCount: 5000 });

    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("partial");
    expect(result.error).toContain("90%");
    expect(result.archived).toBe(0);
    expect(countVacancies()).toBe(949);
  });
});

describe("runSync: broken markup", () => {
  it("fails without touching vacancies when a page is not a listing", async () => {
    server = await startSiteServer({ overrides: { 5: "<html><body>captcha</body></html>" } });

    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("failed");
    expect(result.error).toContain("page 5");
    expect(countVacancies()).toBe(0);
    expect(getLastSyncRun(db)?.status).toBe("failed");
  });
});

describe("runSync: the lock and the archive", () => {
  it("refuses to crawl while another run holds the lock", async () => {
    server = await startSiteServer();
    const active = startSyncRun(db, process.pid, NOW);

    const result = await runSync(db, {
      baseUrl: server.url,
      sleep: noDelay,
      skipOcr: true,
      now: () => new Date(NOW.getTime() + 60_000),
    });

    expect(result.status).toBe("locked");
    expect(result.runId).toBe(active.id);
    expect(result.error).toContain("in progress");
    expect(server.requests).toHaveLength(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM sync_runs").get() as { n: number }).n).toBe(1);
  });

  it("archives a vacancy the site no longer lists on a complete pass", async () => {
    server = await startSiteServer();
    upsertVacancy(
      db,
      makeCard({ externalId: "15_999999" }),
      new Date(NOW.getTime() - 3 * 24 * 60 * 60 * 1000),
    );

    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("ok");
    expect(result.archived).toBe(1);
    const row = db
      .prepare("SELECT removed_at FROM vacancies WHERE external_id = '15_999999'")
      .get() as { removed_at: string | null };
    expect(row.removed_at).toBe(NOW.toISOString());
  });
});

/** A handle whose vacancy inserts fail, standing in for a disk or SQLITE_BUSY error. */
function dbThatFailsWrites(): Database.Database {
  return new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if (property === "prepare" && String(args[0]).includes("INSERT INTO vacancies")) {
          throw new Error("disk I/O error");
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as Database.Database;
}

describe("runSync: the findings of the final review", () => {
  it("fails when page 1 never answers, since the shape of the section is unknown", async () => {
    server = await startSiteServer({ failures: { 1: Infinity } });

    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("failed");
    expect(result.error).toContain("page 1");
    expect(result.pagesTotal).toBeNull();
    expect(countVacancies()).toBe(0);
  });

  it("counts a vacancy once when the site serves the same page twice", async () => {
    server = await startSiteServer();
    const baseUrl = server.url;
    const fetchPage = async (url: string): Promise<string> => {
      const target = url.includes("page=3") ? url.replace("page=3", "page=2") : url;
      return (await fetch(target)).text();
    };

    const result = await runSync(db, { baseUrl, fetchPage, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("ok");
    expect(result.found).toBe(899);
    expect(result.inserted).toBe(899);
    expect(countVacancies()).toBe(899);
  });

  it("names the page whose markup broke, not a page that was merely lost", async () => {
    server = await startSiteServer({
      failures: { 2: Infinity },
      overrides: { 3: "<html><body>captcha</body></html>" },
    });

    const result = await runSync(db, { baseUrl: server.url, sleep: noDelay, skipOcr: true, now: () => NOW });

    expect(result.status).toBe("failed");
    expect(result.error).toContain("page 3");
  });

  it("closes the run failed when the write itself breaks, so no lock is left behind", async () => {
    server = await startSiteServer();

    const result = await runSync(dbThatFailsWrites(), {
      baseUrl: server.url,
      sleep: noDelay,
      skipOcr: true,
      now: () => NOW,
    });

    expect(result.status).toBe("failed");
    expect(result.error).toContain("disk I/O error");
    expect(getLastSyncRun(db)?.status).toBe("failed");
    expect(getCurrentSyncRun(db)).toBeNull();
    expect(countVacancies()).toBe(0);
  });

  it("gives up on a page that accepts the request but never answers", async () => {
    server = await startSiteServer({ hangs: { 2: true } });

    const result = await runSync(db, {
      baseUrl: server.url,
      sleep: noDelay,
      skipOcr: true,
      now: () => NOW,
      timeoutMs: 100,
    });

    expect(result.status).toBe("partial");
    expect(result.error).toContain("page 2");
    expect(result.pagesDone).toBe(18);
  });
});
