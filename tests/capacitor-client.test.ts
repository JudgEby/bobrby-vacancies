import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { bootFromDriver } from "../adapters/capacitor/boot";
import { createCapacitorAppDataClient } from "../adapters/capacitor/client";
import { migrateCapacitorDatabase } from "../adapters/capacitor/migrations";
import { OCR_ENGINE_WASM } from "../adapters/capacitor/ocr-key";
import { createCapacitorRepositories } from "../adapters/capacitor/repositories";
import { createSyncController, type SyncController } from "../adapters/capacitor/sync-controller";
import { AppDataError, type AppDataClient } from "../app/_data/app-data";
import { prepareVacancy } from "../core/domain/cards";
import { SchemaTooNewError } from "../core/domain/migrations";
import type { HttpPort } from "../core/ports/http";
import type { OcrEngine } from "../core/ports/ocr";
import type { Repositories } from "../core/ports/repositories";
import { INTERRUPTED_ERROR } from "../core/domain/sync";
import { TagRequestError } from "../lib/tag-client";
import { makeCard } from "./helpers/card";
import { createNodeDriver, type NodeDriver } from "./helpers/sqlite-node-driver";
import { createTempStorage } from "./helpers/temp-storage";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_2_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const sha256Hex = async (input: string | Uint8Array): Promise<string> =>
  createHash("sha256")
    .update(typeof input === "string" ? input : Buffer.from(input))
    .digest("hex");

const NOW = new Date("2026-12-19T12:00:00.000Z");

function listingPage(): string {
  const card =
    '<div class="obn__item" rec_id="15_700" data-vip="0">' +
    '<a class="obn__item-title" href="/job/vacancy/700">Водитель</a>' +
    '<div class="obn__item-info-desc">Текст объявления с контактами</div>' +
    '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
    `<li class="card-simple__phones"><div class="null-phone"><img src="data: image/png;base64,${PNG_BASE64}"/></div></li>` +
    `<li class="obn__item-contacts-email"><img src="data: image/png;base64,${PNG_2_BASE64}"/></li>` +
    "</div>";
  return `<span class="page_listing_counter">1</span><div class="page_listing_container">${card}</div>`;
}

interface FakeHttp {
  port: HttpPort;
  requests: string[];
  holdPage(): void;
  release(): void;
  setFailing(value: boolean): void;
}

function createFakeHttp(): FakeHttp {
  const requests: string[] = [];
  let hold: Promise<void> | null = null;
  let releaseHold: (() => void) | null = null;
  let failing = false;
  return {
    requests,
    port: {
      async getText(url) {
        requests.push(url);
        if (hold !== null) await hold;
        if (failing) throw new Error(`HTTP 500 for ${url}`);
        return listingPage();
      },
    },
    holdPage() {
      hold = new Promise<void>((resolve) => {
        releaseHold = resolve;
      });
    },
    release() {
      hold = null;
      releaseHold?.();
      releaseHold = null;
    },
    setFailing(value: boolean) {
      failing = value;
    },
  };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

interface Harness {
  driver: NodeDriver;
  file: string;
  dir: string;
  repos: Repositories;
  controller: SyncController;
  client: AppDataClient;
  http: FakeHttp;
  engineCalls: { count: number };
}

async function openHarness(options: { hold?: boolean } = {}): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-cap-client-"));
  const file = join(dir, "databases", "app.db");
  mkdirSync(join(dir, "databases"), { recursive: true });
  const driver = createNodeDriver(file);
  cleanups.push(() => {
    driver.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  const storage = createTempStorage(file);
  await migrateCapacitorDatabase(driver, storage);
  const repos = createCapacitorRepositories(driver);
  const http = createFakeHttp();
  if (options.hold === true) http.holdPage();
  const engineCalls = { count: 0 };
  const createEngine = (): OcrEngine => ({
    async recognise() {
      engineCalls.count += 1;
      return "+375291234567";
    },
    async close() {},
  });
  const controller = createSyncController({
    repos,
    http: http.port,
    hash: { sha256Hex },
    createEngine,
    sleep: async () => {},
    now: () => NOW,
  });
  const client = createCapacitorAppDataClient({ repos, controller, now: () => NOW });
  return { driver, file, dir, repos, controller, client, http, engineCalls };
}

async function seedVacancy(
  repos: Repositories,
  overrides: Parameters<typeof makeCard>[0] = {},
): Promise<number> {
  const prepared = await prepareVacancy(makeCard(overrides), sha256Hex);
  const result = await repos.vacancies.upsert(prepared, new Date("2026-12-19T10:00:00.000Z"));
  return result.id;
}

describe("capacitor in-process data client", () => {
  it("serves empty screens on a fresh base and says a crawl is due", async () => {
    const { client } = await openHarness();

    const sidebar = await client.sidebar();
    expect(sidebar.model.total).toBe(0);
    expect(sidebar.model.sync.autoSyncDue).toBe(true);
    expect(sidebar.model.sync.autoSyncEnabled).toBe(true);
    expect(sidebar.now.toISOString()).toBe(NOW.toISOString());

    const list = await client.listPage({});
    expect(list.model.vacancies).toEqual([]);
    expect(list.model.tab).toBe("unmarked");

    expect(await client.detailPage("999999")).toBeNull();
    expect(await client.detailPage("abc")).toBeNull();

    const window = await client.listWindow(new URLSearchParams("tab=all&offset=0&limit=10"));
    expect(window).toEqual({ items: [], total: 0 });
    await expect(
      client.listWindow(new URLSearchParams("tab=all&offset=abc&limit=10")),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("applies state commands, records undo chips and maps failures to statuses", async () => {
    const { client, repos } = await openHarness();
    const id = await seedVacancy(repos);

    await client.applyState({ action: "status", id, status: "favorite" });
    expect((await client.detailPage(String(id)))?.model.vacancy.status).toBe("favorite");
    const chips = await repos.actions.readRecent();
    expect(chips).toHaveLength(1);
    await client.undo(chips[0].id);
    expect((await client.detailPage(String(id)))?.model.vacancy.status).toBe("none");
    expect(await repos.actions.readRecent()).toEqual([]);
    await expect(client.undo(chips[0].id)).rejects.toMatchObject({ status: 404 });

    await client.applyState({ action: "note", id, note: "позвонить" });
    expect((await client.detailPage(String(id)))?.model.vacancy.note).toBe("позвонить");

    await client.applyState({ action: "status-many", ids: [id], status: "responded" });
    expect((await client.detailPage(String(id)))?.model.vacancy.status).toBe("responded");

    await client.applyState({ action: "hide-employer", id });
    expect(await repos.state.getHiddenEmployer("100000000")).toEqual({ company: "ООО Тест" });

    const noUnp = await seedVacancy(repos, { externalId: "15_2", unp: null });
    await expect(client.applyState({ action: "hide-employer", id: noUnp })).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      client.applyState({ action: "status", id: 424242, status: "favorite" }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      client.applyState({ action: "tag-add", id, tagId: 555 }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("saves the text size and the automatic switch, refusing off-grid values", async () => {
    const { client } = await openHarness();
    expect(await client.setTextScale(120)).toEqual({ textScale: 120 });
    expect((await client.sidebar()).model.textScalePercent).toBe(120);
    await expect(client.setTextScale(113)).rejects.toMatchObject({ status: 400 });

    expect(await client.setTheme("cocoa")).toEqual({ theme: "cocoa" });
    expect((await client.sidebar()).model.theme).toBe("cocoa");
    await expect(
      client.setTheme("neon" as Parameters<AppDataClient["setTheme"]>[0]),
    ).rejects.toMatchObject({ status: 400 });
    expect((await client.sidebar()).model.theme).toBe("cocoa");

    expect(await client.setAutoSync(false)).toEqual({ autoSync: false });
    const sidebar = await client.sidebar();
    expect(sidebar.model.sync.autoSyncEnabled).toBe(false);
    expect(sidebar.model.sync.autoSyncDue).toBe(false);
  });

  it("manages the tag dictionary in process with the HTTP route's errors", async () => {
    const { client, repos } = await openHarness();
    const vacancyId = await seedVacancy(repos);

    expect(await client.tags.list()).toEqual([]);
    const tag = await client.tags.create("Работа", "green");
    expect(tag.name).toBe("Работа");
    expect(await client.tags.list()).toEqual([{ ...tag, count: 0 }]);

    const duplicate = await client.tags
      .create("работа", "rose")
      .catch((error: unknown) => error);
    expect(duplicate).toBeInstanceOf(TagRequestError);
    expect((duplicate as TagRequestError).status).toBe(409);
    expect((duplicate as TagRequestError).message).toBe("Такой тэг уже есть");

    await client.tags.attach(vacancyId, tag.id);
    expect(await client.tags.list()).toEqual([{ ...tag, count: 1 }]);
    await client.tags.detach(vacancyId, tag.id);
    expect(await client.tags.list()).toEqual([{ ...tag, count: 0 }]);

    const renamed = await client.tags.update(tag.id, "Удалёнка", "blue");
    expect(renamed).toEqual({ id: tag.id, name: "Удалёнка", color: "blue" });
    await client.tags.remove(tag.id);
    expect(await client.tags.list()).toEqual([]);

    const unknown = await client.tags.attach(vacancyId, 9999).catch((error: unknown) => error);
    expect(unknown).toBeInstanceOf(TagRequestError);
    expect((unknown as TagRequestError).status).toBe(404);
  });

  it("runs a crawl in process: one at a time, cards stored and OCR contacts filled", async () => {
    const harness = await openHarness({ hold: true });
    const { client, controller, repos, http, engineCalls } = harness;

    expect(await client.startSync()).toEqual({ pid: null });
    expect(controller.isRunning()).toBe(true);

    const second = await client.startSync().catch((error: unknown) => error);
    expect(second).toBeInstanceOf(AppDataError);
    expect((second as AppDataError).status).toBe(409);
    expect((second as AppDataError).message).toBe("sync already running");

    http.release();
    await controller.whenIdle();
    expect(controller.isRunning()).toBe(false);

    const last = await repos.syncRuns.getLast();
    expect(last?.status).toBe("ok");
    expect(last?.pid).toBeNull();
    expect(last?.found).toBe(1);
    expect(last?.inserted).toBe(1);
    expect(last?.ocrTotal).toBe(2);
    expect(engineCalls.count).toBe(2);

    const list = await client.listPage({ tab: "all" });
    expect(list.model.vacancies).toHaveLength(1);
    const id = list.model.vacancies[0].id;
    const detail = await client.detailPage(String(id));
    const phone = detail?.model.vacancy.contacts.find((contact) => contact.kind === "phone");
    expect(phone).toMatchObject({
      value: "+375291234567",
      valueRaw: "+375291234567",
      valid: true,
    });

    // The cache now knows the engine version used by the phone.
    const cache = await repos.ocr.readCache(OCR_ENGINE_WASM);
    expect(cache.length).toBeGreaterThan(0);
  });

  it("keeps existing cards and archives nothing when a crawl fails", async () => {
    const { client, controller, repos, http } = await openHarness();
    const old = await seedVacancy(repos, { externalId: "15_1" });
    expect((await repos.vacancies.get(old, NOW))?.removedAt).toBeNull();

    http.setFailing(true);
    await client.startSync();
    await controller.whenIdle();

    const status = await client.syncStatus();
    expect(status.current).toBeNull();
    expect(status.last?.status).toBe("failed");
    expect(status.last?.error).toContain("page 1: HTTP 500");
    expect(status.last?.archived).toBe(0);
    expect((await repos.vacancies.get(old, NOW))?.removedAt).toBeNull();

    const sidebar = await client.sidebar();
    expect(sidebar.model.total).toBe(1);
  });
});

async function waitFor(predicate: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition not reached");
}

function openRawBoot(): {
  driver: NodeDriver;
  file: string;
  storage: ReturnType<typeof createTempStorage>;
} {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-cap-boot-"));
  const file = join(dir, "databases", "app.db");
  mkdirSync(join(dir, "databases"), { recursive: true });
  const driver = createNodeDriver(file);
  cleanups.push(() => {
    driver.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  return { driver, file, storage: createTempStorage(file) };
}

describe("capacitor boot and lifecycle", () => {
  it("closes a running row before the first read and makes the base due at once", async () => {
    const { driver, storage } = openRawBoot();
    await migrateCapacitorDatabase(driver, storage);
    const repos = createCapacitorRepositories(driver);
    const running = await repos.syncRuns.start(42, new Date(NOW.getTime() - 60_000));

    const booted = await bootFromDriver(driver, {
      storage,
      http: createFakeHttp().port,
      createEngine: () => ({
        async recognise() {
          return "";
        },
        async close() {},
      }),
      now: () => NOW,
      watchAppState: async () => ({ remove: async () => {} }),
    });
    cleanups.push(() => {
      void booted.close();
    });

    const status = await booted.client.syncStatus();
    expect(status.current).toBeNull();
    expect(status.last?.id).toBe(running.id);
    expect(status.last?.status).toBe("failed");
    expect(status.last?.error).toBe(INTERRUPTED_ERROR);
    expect(status.last?.archived).toBe(0);
    expect(status.autoSyncDue).toBe(true);
    expect((await booted.client.sidebar()).model.sync.autoSyncDue).toBe(true);
  });

  it("refuses a newer schema before anything reads the database", async () => {
    const { driver, storage } = openRawBoot();
    driver.raw.exec("PRAGMA user_version = 9");

    const thrown = await bootFromDriver(driver, {
      storage,
      http: createFakeHttp().port,
      createEngine: () => ({
        async recognise() {
          return "";
        },
        async close() {},
      }),
      now: () => NOW,
      watchAppState: async () => ({ remove: async () => {} }),
    }).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(SchemaTooNewError);
    expect(driver.raw.open).toBe(false);
  });

  it("refreshes on resume, reconciling a dead crawl only when nothing runs in process", async () => {
    const { driver, storage } = openRawBoot();
    await migrateCapacitorDatabase(driver, storage);
    const repos = createCapacitorRepositories(driver);
    const http = createFakeHttp();
    const listenerBox: { fn: ((active: boolean) => void) | null } = { fn: null };
    const fire = (active: boolean): void => {
      listenerBox.fn?.(active);
    };

    const booted = await bootFromDriver(driver, {
      storage,
      http: http.port,
      createEngine: () => ({
        async recognise() {
          return "+375291234567";
        },
        async close() {},
      }),
      sleep: async () => {},
      now: () => NOW,
      watchAppState: async (active) => {
        listenerBox.fn = active;
        return { remove: async () => {} };
      },
    });
    cleanups.push(() => {
      void booted.close();
    });

    let resumed = 0;
    const unsubscribe = booted.subscribeResume(() => {
      resumed += 1;
    });

    await repos.syncRuns.start(42, NOW);
    fire(false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(resumed).toBe(0);
    expect(await repos.syncRuns.getCurrent()).not.toBeNull();

    fire(true);
    await waitFor(async () => (await repos.syncRuns.getCurrent()) === null);
    expect(resumed).toBe(1);
    expect((await repos.syncRuns.getLast())?.error).toBe(INTERRUPTED_ERROR);

    // While a crawl is alive in process, resume must not close its row.
    http.holdPage();
    await booted.client.startSync();
    resumed = 0;
    fire(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resumed).toBe(1);
    expect(await repos.syncRuns.getCurrent()).not.toBeNull();
    http.release();
    await waitFor(async () => (await repos.syncRuns.getCurrent()) === null);
    expect((await repos.syncRuns.getLast())?.status).toBe("ok");
    unsubscribe();
  });
});
