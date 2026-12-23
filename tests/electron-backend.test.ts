import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { createDesktopBackend, type DesktopBackend } from "../electron/app-backend";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import { prepareVacancy } from "../core/domain/cards";
import { startSyncRun } from "../lib/sync-runs";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-19T12:00:00.000Z");

async function seedVacancy(
  repos: ReturnType<typeof createDesktopRepositories>,
  card = makeCard(),
): Promise<number> {
  const prepared = await prepareVacancy(card, async (input) =>
    createHash("sha256")
      .update(typeof input === "string" ? input : Buffer.from(input))
      .digest("hex"),
  );
  await repos.vacancies.upsert(prepared, NOW);
  return 1;
}

interface Harness {
  test: TestDatabase;
  backend: DesktopBackend;
  launched: number;
  killed: number[];
}

const opened: TestDatabase[] = [];

afterEach(() => {
  while (opened.length > 0) opened.pop()?.close();
});

function makeBackend(options: {
  launch?: () => number | null;
  kill?: (pid: number) => boolean;
} = {}): Harness {
  const test = createTestDatabase();
  opened.push(test);
  const repos = createDesktopRepositories(test.db);
  const harness: Harness = {
    test,
    launched: 0,
    killed: [],
    backend: createDesktopBackend({
      db: test.db,
      repos,
      launchSync:
        options.launch ??
        (() => {
          harness.launched += 1;
          return 4242;
        }),
      kill:
        options.kill ??
        ((pid) => {
          harness.killed.push(pid);
          return true;
        }),
      now: () => NOW,
    }),
  };
  return harness;
}

describe("desktop backend IPC replies", () => {
  it("answers the sidebar, list page and list window with an ISO clock", async () => {
    const { backend } = makeBackend();

    const sidebar = await backend.invoke("sidebar", undefined);
    expect(sidebar.ok).toBe(true);
    if (sidebar.ok) {
      const value = sidebar.value as { model: { total: number }; now: string };
      expect(value.model.total).toBe(0);
      expect(value.now).toBe(NOW.toISOString());
    }

    const list = await backend.invoke("listPage", {
      tab: "all",
      shown: null,
      q: null,
      tags: null,
      tagsMode: null,
    });
    expect(list.ok).toBe(true);
    if (list.ok) expect((list.value as { now: string }).now).toBe(NOW.toISOString());

    const window = await backend.invoke("listWindow", { tab: "all" });
    expect(window).toEqual({ ok: true, value: { items: [], total: 0 } });
  });

  it("returns null for a missing detail page and validates settings/state inputs", async () => {
    const harness = makeBackend();
    const { backend, test } = harness;
    const repos = createDesktopRepositories(test.db);
    await seedVacancy(repos);

    expect(await backend.invoke("detailPage", { id: "999" })).toEqual({
      ok: true,
      value: null,
    });
    const found = await backend.invoke("detailPage", { id: "1" });
    expect(found.ok).toBe(true);
    if (found.ok) expect((found.value as { model: { vacancy: { id: number } } }).model.vacancy.id).toBe(1);

    const badScale = await backend.invoke("setTextScale", 200);
    expect(badScale).toMatchObject({ ok: false, status: 400 });
    expect(await backend.invoke("setTextScale", 120)).toEqual({
      ok: true,
      value: { textScale: 120 },
    });
    expect(await backend.invoke("setAutoSync", "yes")).toMatchObject({ ok: false, status: 400 });
    expect(await backend.invoke("setAutoSync", false)).toEqual({
      ok: true,
      value: { autoSync: false },
    });

    for (const badTheme of ["neon", 42, null, true]) {
      expect(await backend.invoke("setTheme", badTheme)).toMatchObject({ ok: false, status: 400 });
    }
    expect(await backend.invoke("setTheme", "twilight")).toEqual({
      ok: true,
      value: { theme: "twilight" },
    });
    const themed = await backend.invoke("sidebar", undefined);
    expect(themed.ok).toBe(true);
    if (themed.ok) {
      expect((themed.value as { model: { theme: string } }).model.theme).toBe("twilight");
    }

    expect(
      await backend.invoke("applyState", { action: "status", id: 999, status: "favorite" }),
    ).toMatchObject({ ok: false, status: 404 });
    expect(await backend.invoke("applyState", "garbage")).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await backend.invoke("applyState", { action: "status", id: 1, status: "favorite" }),
    ).toEqual({ ok: true, value: { ok: true } });
  });

  it("answers 409 for hiding an employer on a vacancy without a UNP", async () => {
    const harness = makeBackend();
    const repos = createDesktopRepositories(harness.test.db);
    await seedVacancy(repos, makeCard({ unp: null }));

    const reply = await harness.backend.invoke("applyState", { action: "hide-employer", id: 1 });
    expect(reply).toMatchObject({ ok: false, status: 409 });
  });

  it("round-trips tags and maps duplicate names and unknown undo ids", async () => {
    const { backend, test } = makeBackend();
    const repos = createDesktopRepositories(test.db);
    await seedVacancy(repos);

    expect(await backend.invoke("tags.list", undefined)).toEqual({ ok: true, value: { tags: [] } });

    const created = await backend.invoke("tags.create", { name: "срочно", color: "green" });
    expect(created.ok).toBe(true);
    const tag = created.ok ? (created.value as { tag: { id: number; name: string } }).tag : null;
    expect(tag).toMatchObject({ name: "срочно" });

    expect(
      await backend.invoke("tags.create", { name: "срочно", color: "green" }),
    ).toMatchObject({ ok: false, status: 409 });
    expect(await backend.invoke("tags.create", { name: 42 })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await backend.invoke("tags.attach", { vacancyId: 1, tagId: tag!.id }),
    ).toEqual({ ok: true, value: { ok: true } });
    expect(
      await backend.invoke("tags.detach", { vacancyId: 1, tagId: tag!.id }),
    ).toEqual({ ok: true, value: { ok: true } });
    expect(await backend.invoke("undo", { id: 99999 })).toMatchObject({ ok: false, status: 404 });
    expect(await backend.invoke("undo", "x")).toMatchObject({ ok: false, status: 400 });
  });

  it("reports an unknown method as a 400", async () => {
    const { backend } = makeBackend();
    expect(await backend.invoke("nope", undefined)).toEqual({
      ok: false,
      status: 400,
      error: "unknown method",
    });
  });
});

describe("desktop backend crawl control", () => {
  it("starts one crawl, refuses a second while the lock is held and cancels it", async () => {
    const harness = makeBackend();
    const { backend, test } = harness;

    expect(await backend.invoke("startSync", undefined)).toEqual({
      ok: true,
      value: { pid: 4242 },
    });
    expect(harness.launched).toBe(1);
    expect(backend.crawlRunning()).toBe(false);

    startSyncRun(test.db, 4242, NOW);
    expect(backend.crawlRunning()).toBe(true);

    expect(await backend.invoke("startSync", undefined)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(harness.launched).toBe(1);

    backend.cancelCrawl();
    expect(harness.killed).toEqual([4242]);
    expect(backend.crawlRunning()).toBe(false);
    const row = test.db.prepare("SELECT status, error FROM sync_runs ORDER BY id DESC LIMIT 1").get() as {
      status: string;
      error: string;
    };
    expect(row.status).toBe("failed");
    expect(row.error).toContain("cancelled");
  });

  it("maps a launcher failure to a 500 reply", async () => {
    const harness = makeBackend({
      launch: () => {
        throw new Error("spawn failed");
      },
    });
    expect(await harness.backend.invoke("startSync", undefined)).toMatchObject({
      ok: false,
      status: 500,
    });
  });
});
