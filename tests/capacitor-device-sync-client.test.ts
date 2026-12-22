import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { migrateCapacitorDatabase } from "../adapters/capacitor/migrations";
import {
  createDeviceSyncGuestBridge,
  DeviceSyncRequestError,
  normalizeAddress,
  pairWithComputer,
  syncWithComputer,
  type DeviceSyncHttp,
} from "../adapters/capacitor/device-sync-client";
import { createCapacitorRepositories } from "../adapters/capacitor/repositories";
import {
  DEVICE_SYNC_PROTOCOL,
  type ApplySummary,
  type ContactRow,
  type OcrCacheRow,
  type OwnerPackage,
  type SyncProgress,
  type VacancyRow,
} from "../core/domain/device-sync";
import { SCHEMA_VERSION } from "../lib/migrations";
import { createNodeDriver, type NodeDriver } from "./helpers/sqlite-node-driver";
import { createTempStorage } from "./helpers/temp-storage";

const NOW = new Date("2026-12-21T12:00:00.000Z");
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

async function openPhone() {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-sync-client-"));
  const file = join(dir, "databases", "app.db");
  mkdirSync(join(dir, "databases"), { recursive: true });
  const driver = createNodeDriver(file);
  await migrateCapacitorDatabase(driver, createTempStorage(file));
  cleanups.push(() => {
    driver.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  return { repos: createCapacitorRepositories(driver), driver };
}

interface RequestOptions {
  url: string;
  method: string;
  headers?: Record<string, string>;
  data?: unknown;
}

interface FakeResponse {
  status: number;
  data: unknown;
}

function fakeHttp(handler: (options: RequestOptions) => FakeResponse | Promise<FakeResponse>) {
  const calls: RequestOptions[] = [];
  const http: DeviceSyncHttp = {
    async request(options) {
      calls.push(options);
      return handler(options);
    },
  };
  return { http, calls };
}

const PHONE = { id: "phone-1", name: "realme", platform: "android" as const };
const PC = { id: "pc-1", name: "PC", platform: "desktop" as const };

const stub = (externalId: string) => ({
  externalId,
  url: `https://bobr.by/job/vacancy/${externalId}.html`,
  title: "Продавец",
  company: null,
  unp: null,
  salaryRaw: null,
  city: null,
  publishedRaw: "9 декабря 15:26",
  publishedAt: "2026-12-09T12:26:00.000Z",
  firstSeenAt: "2026-12-10T10:00:00.000Z",
  lastSeenAt: "2026-12-10T10:00:00.000Z",
});

const EMPTY_SUMMARY: ApplySummary = {
  stubs: 0,
  vacancies: 0,
  contacts: 0,
  images: 0,
  ocr: 0,
  state: 0,
  hidden: 0,
  tags: 0,
  links: 0,
  dropped: 0,
};

const summary = (overrides: Partial<ApplySummary> = {}): ApplySummary => ({
  ...EMPTY_SUMMARY,
  ...overrides,
});

function pkg(parts: Partial<OwnerPackage>): OwnerPackage {
  return {
    protocol: DEVICE_SYNC_PROTOCOL,
    device: PC,
    generatedAt: NOW.toISOString(),
    stubs: [],
    vacancies: [],
    contacts: [],
    ocrCache: [],
    state: [],
    hidden: [],
    tags: [],
    links: [],
    tombstones: [],
    ...parts,
  };
}

function vacancyRow(externalId: string, overrides: Partial<VacancyRow> = {}): VacancyRow {
  return {
    externalId,
    url: `https://bobr.by/job/vacancy/${externalId}.html`,
    title: "Продавец",
    descriptionHtml: "<p>Описание</p>",
    descriptionText: "Описание",
    salaryRaw: "1000 BYN",
    contactName: "Анна",
    company: "ООО Тест",
    companyUrl: null,
    unp: "100000000",
    city: "Бобруйск",
    publishedRaw: "9 декабря 15:26",
    publishedAt: "2026-12-09T12:26:00.000Z",
    isVip: false,
    firstSeenAt: "2026-12-10T10:00:00.000Z",
    lastSeenAt: "2026-12-10T10:00:00.000Z",
    removedAt: null,
    contentHash: `hash-${externalId}`,
    ...overrides,
  };
}

function contactRow(externalId: string, imageHash: string): ContactRow {
  return {
    externalId,
    kind: "phone",
    position: 0,
    operator: "velcom",
    imageHash,
    value: "80291234567",
    valueRaw: "8 029 123-45-67",
    valid: true,
  };
}

function ocrRow(imageHash: string): OcrCacheRow {
  return {
    imageHash,
    engine: "engine-a",
    kind: "phone",
    text: "8 029 123-45-67",
    valid: true,
    attempts: 1,
    createdAt: NOW.toISOString(),
  };
}

function imageRow(hash: string, bytes: string) {
  return { hash, bytesBase64: Buffer.from(bytes).toString("base64") };
}

const emptyInventory = { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null };

function deps(
  repos: Awaited<ReturnType<typeof openPhone>>["repos"],
  http: DeviceSyncHttp,
  extra: {
    sleep?: (ms: number) => Promise<void>;
    onProgress?: (progress: SyncProgress) => void;
    onPeerActivity?: (activity: { phase: string; progress: SyncProgress | null } | null) => void;
    statusPollMs?: number;
    heartbeatMs?: number;
  } = {},
) {
  return { repositories: repos, http, now: () => NOW, makeId: () => "phone-uuid", ...extra };
}

function peer(id = "pc-1") {
  return {
    id,
    name: "PC",
    platform: "desktop" as const,
    tokenHash: "secret-token",
    createdAt: "2026-12-21T09:00:00.000Z",
    lastSyncAt: null,
  };
}

describe("normalizeAddress", () => {
  it("adds http:// and strips a trailing slash", () => {
    expect(normalizeAddress("192.168.1.5:51823")).toBe("http://192.168.1.5:51823");
    expect(normalizeAddress("http://192.168.1.5:51823/")).toBe("http://192.168.1.5:51823");
    expect(() => normalizeAddress("  ")).toThrow(DeviceSyncRequestError);
  });
});

describe("pairWithComputer", () => {
  it("stores the computer, its token and the local device identity", async () => {
    const { repos } = await openPhone();
    const { http, calls } = fakeHttp((options) => {
      expect(options.url).toBe("http://192.168.1.5:51823/device-sync/v1/pair");
      const body = options.data as Record<string, unknown>;
      expect(body).toMatchObject({ code: "482913", protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION });
      expect(body.device).toMatchObject({ platform: "android", id: "phone-uuid", name: "Телефон" });
      return {
        status: 200,
        data: { token: "secret-token", device: PC, serverTime: NOW.toISOString() },
      };
    });
    const paired = await pairWithComputer(deps(repos, http), "192.168.1.5:51823", " 482913 ");
    expect(calls).toHaveLength(1);
    expect(paired).toEqual({
      id: "pc-1",
      name: "PC",
      platform: "desktop",
      tokenHash: "secret-token",
      createdAt: NOW.toISOString(),
      lastSyncAt: null,
    });
    expect(await repos.deviceSync.listDevices()).toEqual([paired]);
    expect(await repos.settings.get("device-id")).toBe("phone-uuid");
    expect(await repos.settings.get("device-name")).toBe("Телефон");
  });

  it("surfaces the wrong-code refusal", async () => {
    const { repos } = await openPhone();
    const { http } = fakeHttp(() => ({ status: 403, data: { error: "Код неверен или устарел" } }));
    await expect(pairWithComputer(deps(repos, http), "192.168.1.5:51823", "000000")).rejects.toMatchObject({
      name: "DeviceSyncRequestError",
      status: 403,
      message: "Код неверен или устарел",
    });
    expect(await repos.deviceSync.listDevices()).toEqual([]);
  });
});

describe("syncWithComputer", () => {
  it("runs inventory then exchange, sends its own package and applies the reply", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.deviceSync.applyOwnerPackage(
      pkg({
        device: PHONE,
        stubs: [stub("15_2002")],
        state: [{ externalId: "15_2002", status: "responded", note: "моя", updatedAt: "2026-12-21T10:05:00.000Z" }],
      }),
      NOW,
    );
    const serverReply = pkg({
      stubs: [stub("15_1001")],
      state: [{ externalId: "15_1001", status: "favorite", note: null, updatedAt: "2026-12-21T10:00:00.000Z" }],
    });
    const { http, calls } = fakeHttp((options) => {
      expect(options.headers?.authorization).toBe("Bearer secret-token");
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/progress")) return { status: 200, data: { status: "ok" } };
      if (options.url.endsWith("/status")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            serverTime: NOW.toISOString(),
            phase: "waiting-phone",
            progress: null,
            peerProgress: null,
          },
        };
      }
      if (options.url.endsWith("/receipt")) return { status: 200, data: { status: "ok", report: null } };
      expect(options.url.endsWith("/exchange")).toBe(true);
      const body = options.data as Record<string, unknown>;
      expect(body.mode).toBe("merge");
      const sent = body.package as OwnerPackage;
      expect(sent.state.map((row) => row.externalId)).toEqual(["15_2002"]);
      expect(sent.stubs.map((row) => row.externalId)).toEqual(["15_2002"]);
      return {
        status: 200,
        data: { status: "ok", package: serverReply, summary: summary({ stubs: 1, state: 1 }), serverTime: NOW.toISOString() },
      };
    });
    const outcome = await syncWithComputer(deps(repos, http), peerRow, {
      address: "192.168.1.5:51823",
    });
    const endpoints = calls
      .map((entry) => entry.url.replace("http://192.168.1.5:51823/device-sync/v1/", ""))
      .filter((endpoint) => endpoint === "inventory" || endpoint === "exchange" || endpoint === "receipt");
    expect(endpoints).toEqual(["inventory", "exchange", "receipt"]);
    expect(outcome.applied).toEqual(summary({ stubs: 1, state: 1 }));
    expect(outcome.warning).toBeNull();
    const own = await repos.deviceSync.buildOwnerPackage({ device: PHONE, onlyStubs: [], now: NOW });
    expect(own.state.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);
    expect((await repos.deviceSync.listDevices())[0]?.lastSyncAt).toBe(NOW.toISOString());
  });

  it("surfaces the «Обновите приложение» refusal on a version mismatch", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const { http } = fakeHttp(() => ({
      status: 409,
      data: { error: "Обновите приложение: версии базы данных не совпадают." },
    }));
    await expect(
      syncWithComputer(deps(repos, http), peerRow, { address: "192.168.1.5:51823" }),
    ).rejects.toThrow(/Обновите приложение/);
  });

  it("leaves the local data untouched and reports a dead computer", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.deviceSync.applyOwnerPackage(
      pkg({
        device: PHONE,
        stubs: [stub("15_2002")],
        state: [{ externalId: "15_2002", status: "responded", note: "остаётся", updatedAt: "2026-12-21T10:05:00.000Z" }],
      }),
      NOW,
    );
    const { http } = fakeHttp(() => {
      throw new Error("ECONNREFUSED");
    });
    await expect(
      syncWithComputer(deps(repos, http), peerRow, { address: "192.168.1.5:51823" }),
    ).rejects.toThrow(/Компьютер не отвечает/);
    const own = await repos.deviceSync.buildOwnerPackage({ device: PHONE, onlyStubs: [], now: NOW });
    expect(own.state).toEqual([
      { externalId: "15_2002", status: "responded", note: "остаётся", updatedAt: "2026-12-21T10:05:00.000Z" },
    ]);
    expect((await repos.deviceSync.listDevices())[0]?.lastSyncAt).toBeNull();
  });

  it("server-source replaces the phone's owner layer with the computer's package", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.deviceSync.applyOwnerPackage(
      pkg({
        device: PHONE,
        stubs: [stub("15_2002")],
        state: [{ externalId: "15_2002", status: "responded", note: "сотрётся", updatedAt: "2026-12-21T10:05:00.000Z" }],
      }),
      NOW,
    );
    const serverReply = pkg({
      stubs: [stub("15_1001")],
      state: [{ externalId: "15_1001", status: "favorite", note: null, updatedAt: "2026-12-21T10:00:00.000Z" }],
    });
    const { http, calls } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return { status: 200, data: { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, serverTime: NOW.toISOString() } };
      }
      if (options.url.endsWith("/progress")) return { status: 200, data: { status: "ok" } };
      if (options.url.endsWith("/status")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            serverTime: NOW.toISOString(),
            phase: "waiting-phone",
            progress: null,
            peerProgress: null,
          },
        };
      }
      if (options.url.endsWith("/receipt")) return { status: 200, data: { status: "ok", report: null } };
      expect((options.data as Record<string, unknown>).mode).toBe("server-source");
      return { status: 200, data: { status: "ok", package: serverReply, summary: summary(), serverTime: NOW.toISOString() } };
    });
    await syncWithComputer(deps(repos, http), peerRow, {
      address: "192.168.1.5:51823",
      mode: "server-source",
    });
    const endpoints = calls
      .map((entry) => entry.url.replace("http://192.168.1.5:51823/device-sync/v1/", ""))
      .filter((endpoint) => endpoint === "inventory" || endpoint === "exchange" || endpoint === "receipt");
    expect(endpoints).toEqual(["inventory", "exchange", "receipt"]);
    const own = await repos.deviceSync.buildOwnerPackage({ device: PHONE, onlyStubs: [], now: NOW });
    expect(own.state.map((row) => row.externalId)).toEqual(["15_1001"]);
  });

  it("client-source polls every two seconds while the computer asks its owner", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const serverReply = pkg({
      stubs: [stub("15_1001")],
      state: [{ externalId: "15_1001", status: "favorite", note: null, updatedAt: "2026-12-21T10:00:00.000Z" }],
    });
    let exchanges = 0;
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return { status: 200, data: { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, serverTime: NOW.toISOString() } };
      }
      if (options.url.endsWith("/progress")) return { status: 200, data: { status: "ok" } };
      if (options.url.endsWith("/receipt")) return { status: 200, data: { status: "ok", report: null } };
      if (!options.url.endsWith("/exchange")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            serverTime: NOW.toISOString(),
            phase: "awaiting-confirm",
            progress: null,
            peerProgress: null,
          },
        };
      }
      exchanges += 1;
      if (exchanges < 3) return { status: 202, data: { status: "awaiting-confirmation" } };
      return { status: 200, data: { status: "ok", package: serverReply, summary: summary({ stubs: 1, state: 1 }), serverTime: NOW.toISOString() } };
    });
    const sleeps: number[] = [];
    const outcome = await syncWithComputer(
      deps(repos, http, {
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      }),
      peerRow,
      { address: "192.168.1.5:51823", mode: "client-source" },
    );
    expect(sleeps).toEqual([2000, 2000]);
    expect(exchanges).toBe(3);
    expect(outcome.applied.state).toBe(1);
  });

  it("client-source stops at once when the computer declines", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return { status: 200, data: { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, serverTime: NOW.toISOString() } };
      }
      return { status: 403, data: { error: "Замена данных на компьютере отклонена" } };
    });
    const sleeps: number[] = [];
    await expect(
      syncWithComputer(deps(repos, http, { sleep: async (ms) => { sleeps.push(ms); } }), peerRow, {
        address: "192.168.1.5:51823",
        mode: "client-source",
      }),
    ).rejects.toThrow(/отклонена/);
    expect(sleeps).toEqual([]);
  });

  it("client-source gives up after a minute of waiting for confirmation", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return { status: 200, data: { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, serverTime: NOW.toISOString() } };
      }
      return { status: 202, data: { status: "awaiting-confirmation" } };
    });
    const sleeps: number[] = [];
    await expect(
      syncWithComputer(deps(repos, http, { sleep: async (ms) => { sleeps.push(ms); } }), peerRow, {
        address: "192.168.1.5:51823",
        mode: "client-source",
      }),
    ).rejects.toMatchObject({ status: 408 });
    expect(sleeps).toHaveLength(30);
  });

  it("guest bridge pairs, remembers the address, syncs and forgets", async () => {
    const { repos } = await openPhone();
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/pair")) {
        return { status: 200, data: { token: "secret-token", device: PC, serverTime: NOW.toISOString() } };
      }
      if (options.url.endsWith("/inventory")) {
        return { status: 200, data: { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, serverTime: NOW.toISOString() } };
      }
      return {
        status: 200,
        data: {
          status: "ok",
          package: pkg({
            stubs: [stub("15_1001")],
            state: [{ externalId: "15_1001", status: "favorite", note: null, updatedAt: "2026-12-21T10:00:00.000Z" }],
          }),
          summary: summary({ stubs: 1, state: 1 }),
          serverTime: NOW.toISOString(),
        },
      };
    });
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http,
      discover: async () => [{ address: "192.168.1.5", port: 51825, name: "PC", protocol: 1 }],
      now: () => NOW,
      makeId: () => "phone-uuid",
    });
    expect((await bridge.state()).paired).toBeNull();
    const discovered = await bridge.discover();
    expect(discovered.discovered).toEqual([
      { address: "192.168.1.5", port: 51825, name: "PC", protocol: 1 },
    ]);
    const paired = await bridge.pair("192.168.1.5:51825", "482913");
    expect(paired.paired).toEqual({ id: "pc-1", name: "PC", lastSyncAt: null, firstSync: true });

    const synced = await bridge.sync("merge");
    expect(synced.paired).toMatchObject({ id: "pc-1", lastSyncAt: NOW.toISOString(), firstSync: false });
    expect(synced.result).toMatchObject({ toPhone: summary({ stubs: 1, state: 1 }), error: null });

    const forgotten = await bridge.forget();
    expect(forgotten.paired).toBeNull();
  });

  it("guest bridge refreshes a stale address when discovery names the paired computer", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "http://192.168.0.50:51000", NOW);
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http: fakeHttp(() => ({ status: 200, data: {} })).http,
      discover: async () => [{ address: "192.168.0.101", port: 63360, name: "PC", protocol: 1, id: "pc-1" }],
      now: () => NOW,
    });
    const after = await bridge.discover();
    expect(after.message).toBe("Адрес компьютера обновлён");
    expect(after.messageTone).toBe("info");
    expect(await repos.settings.get("sync-address:pc-1")).toBe("http://192.168.0.101:63360");
  });

  it("marks a paired computer that discovery cannot find as a warning", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "http://192.168.1.5:51823", NOW);
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http: fakeHttp(() => ({ status: 200, data: {} })).http,
      discover: async () => [],
      now: () => NOW,
    });
    const after = await bridge.discover();
    expect(after.message).toBe("Компьютер не найден в сети");
    expect(after.messageTone).toBe("warning");
  });

  it("keeps a failed sync in the state message instead of throwing", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "http://192.168.1.5:51823", NOW);
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return { status: 200, data: { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, serverTime: NOW.toISOString() } };
      }
      return { status: 500, data: { error: "Сбой на компьютере" } };
    });
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http,
      discover: async () => [],
      now: () => NOW,
    });
    const after = await bridge.sync("merge");
    expect(after.message).toBe("Сбой на компьютере");
    expect(after.messageTone).toBe("error");
    expect(after.syncing).toBe(false);
    expect(after.result).toBeNull();
  });

  it("warns about a clock skew above five minutes", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const serverTime = new Date(NOW.getTime() - 10 * 60_000).toISOString();
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return { status: 200, data: { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, serverTime } };
      }
      return { status: 200, data: { status: "ok", package: pkg({}), summary: summary(), serverTime } };
    });
    const outcome = await syncWithComputer(deps(repos, http), peerRow, { address: "192.168.1.5:51823" });
    expect(outcome.clockSkewMinutes).toBe(10);
    expect(outcome.warning).toMatch(/Часы на телефоне спешат на 10 мин/);
  });

  it("sends its missing catalogue, uploads its images and downloads the server's", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.deviceSync.applyOwnerPackage(
      pkg({
        device: PHONE,
        vacancies: [vacancyRow("15_2002")],
        contacts: [contactRow("15_2002", "phone-img")],
        ocrCache: [ocrRow("phone-img")],
      }),
      NOW,
    );
    await repos.deviceSync.applyImages([imageRow("phone-img", "phone-bytes")], NOW);

    const serverReply = pkg({
      vacancies: [vacancyRow("15_1001")],
      contacts: [contactRow("15_1001", "pc-img")],
      ocrCache: [ocrRow("pc-img")],
    });
    const peerInventory = {
      vacancies: [
        {
          externalId: "15_1001",
          lastSeenAt: "2026-12-10T10:00:00.000Z",
          contentHash: "hash-15_1001",
          removedAt: null,
        },
      ],
      images: ["pc-img"],
      ocr: [{ imageHash: "pc-img", engine: "engine-a", valid: true, attempts: 1 }],
      ownerUpdatedAt: null,
    };
    let uploaded: unknown = null;
    const { http, calls } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: peerInventory,
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/exchange")) {
        const body = options.data as Record<string, unknown>;
        const sent = body.package as OwnerPackage;
        expect(sent.vacancies.map((row) => row.externalId)).toEqual(["15_2002"]);
        expect(sent.contacts).toEqual([contactRow("15_2002", "phone-img")]);
        expect(sent.ocrCache).toEqual([ocrRow("phone-img")]);
        return {
          status: 200,
          data: { status: "ok", package: serverReply, summary: summary(), serverTime: NOW.toISOString() },
        };
      }
      if (options.method === "POST" && options.url.endsWith("/images")) {
        uploaded = options.data;
        return { status: 200, data: { status: "ok", stored: 1 } };
      }
      if (options.method === "GET" && options.url.includes("/images?hashes=")) {
        expect(decodeURIComponent(options.url.split("hashes=")[1] ?? "")).toBe("pc-img");
        return { status: 200, data: { images: [imageRow("pc-img", "pc-bytes")] } };
      }
      throw new Error(`unexpected ${options.method} ${options.url}`);
    });
    const progress: SyncProgress[] = [];
    const outcome = await syncWithComputer(
      deps(repos, http, { onProgress: (next) => progress.push(next) }),
      peerRow,
      { address: "192.168.1.5:51823" },
    );
    expect(uploaded).toMatchObject({ images: [imageRow("phone-img", "phone-bytes")], total: 1 });
    expect(outcome.applied).toMatchObject({ vacancies: 1, contacts: 1, ocr: 1, images: 1 });
    const inventory = await repos.deviceSync.readInventory();
    expect(inventory.vacancies.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);
    expect(inventory.images).toEqual(["pc-img", "phone-img"]);
    const own = await repos.deviceSync.buildOwnerPackage({
      device: PHONE,
      onlyStubs: [],
      full: true,
      now: NOW,
    });
    expect(own.vacancies.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);
    expect(own.contacts.map((row) => row.imageHash).sort()).toEqual(["pc-img", "phone-img"]);
    const stages = progress
      .map((step) => step.stage)
      .filter((stage, index, all) => index === 0 || all[index - 1] !== stage);
    expect(stages).toEqual(["inventory", "exchange", "upload", "apply", "download"]);
    expect(progress).toContainEqual({ stage: "upload", done: 1, total: 1 });
    expect(progress).toContainEqual({ stage: "download", done: 1, total: 1 });
    expect(
      calls.filter((entry) => entry.method === "GET" && entry.url.includes("/images")),
    ).toHaveLength(1);
  });

  it("sends no catalogue rows and fetches no images when the inventories match", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.deviceSync.applyOwnerPackage(
      pkg({
        device: PHONE,
        vacancies: [vacancyRow("15_2002")],
        contacts: [contactRow("15_2002", "phone-img")],
        ocrCache: [ocrRow("phone-img")],
      }),
      NOW,
    );
    await repos.deviceSync.applyImages([imageRow("phone-img", "phone-bytes")], NOW);
    const myInventory = await repos.deviceSync.readInventory();
    const { http, calls } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: myInventory,
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/progress")) return { status: 200, data: { status: "ok" } };
      if (options.url.endsWith("/receipt")) return { status: 200, data: { status: "ok", report: null } };
      if (options.url.endsWith("/status")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            serverTime: NOW.toISOString(),
            phase: "waiting-phone",
            progress: null,
            peerProgress: null,
          },
        };
      }
      if (options.url.endsWith("/exchange")) {
        const sent = (options.data as Record<string, unknown>).package as OwnerPackage;
        expect(sent.vacancies).toEqual([]);
        expect(sent.contacts).toEqual([]);
        expect(sent.ocrCache).toEqual([]);
        expect(sent.stubs).toEqual([]);
        return {
          status: 200,
          data: { status: "ok", package: pkg({}), summary: summary(), serverTime: NOW.toISOString() },
        };
      }
      throw new Error(`unexpected ${options.url}`);
    });
    const outcome = await syncWithComputer(deps(repos, http), peerRow, {
      address: "192.168.1.5:51823",
    });
    expect(outcome.applied).toEqual(summary());
    const endpoints = calls
      .map((entry) => entry.url.replace("http://192.168.1.5:51823/device-sync/v1/", ""))
      .filter((endpoint) => endpoint === "inventory" || endpoint === "exchange" || endpoint === "receipt");
    expect(endpoints).toEqual(["inventory", "exchange", "receipt"]);
  });

  it("server-source replaces the catalogue and downloads every referenced image", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.deviceSync.applyOwnerPackage(
      pkg({
        device: PHONE,
        vacancies: [vacancyRow("15_2002")],
        contacts: [contactRow("15_2002", "old-img")],
      }),
      NOW,
    );
    await repos.deviceSync.applyImages([imageRow("old-img", "old")], NOW);
    const serverReply = pkg({
      vacancies: [vacancyRow("15_1001")],
      contacts: [contactRow("15_1001", "pc-img")],
      ocrCache: [ocrRow("pc-img")],
    });
    const serverInventory = { ...emptyInventory, images: ["pc-img"] };
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: serverInventory,
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/exchange")) {
        return {
          status: 200,
          data: { status: "ok", package: serverReply, summary: summary(), serverTime: NOW.toISOString() },
        };
      }
      if (options.method === "GET" && options.url.includes("/images")) {
        return { status: 200, data: { images: [imageRow("pc-img", "pc-bytes")] } };
      }
      throw new Error(`unexpected ${options.url}`);
    });
    const outcome = await syncWithComputer(deps(repos, http), peerRow, {
      address: "192.168.1.5:51823",
      mode: "server-source",
    });
    expect(outcome.applied).toMatchObject({ vacancies: 1, contacts: 1, ocr: 1, images: 1 });
    const inventory = await repos.deviceSync.readInventory();
    expect(inventory.vacancies.map((row) => row.externalId)).toEqual(["15_1001"]);
    expect(inventory.images).toEqual(["pc-img"]);
    expect(await repos.deviceSync.getImages(["old-img"])).toEqual([]);
  });

  it("client-source sends the full catalogue and uploads all phone images", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.deviceSync.applyOwnerPackage(
      pkg({
        device: PHONE,
        vacancies: [vacancyRow("15_2002")],
        contacts: [contactRow("15_2002", "phone-img")],
        ocrCache: [ocrRow("phone-img")],
      }),
      NOW,
    );
    await repos.deviceSync.applyImages([imageRow("phone-img", "phone-bytes")], NOW);
    let uploaded: unknown = null;
    const { http, calls } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: emptyInventory,
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/exchange")) {
        expect((options.data as Record<string, unknown>).mode).toBe("client-source");
        const sent = (options.data as Record<string, unknown>).package as OwnerPackage;
        expect(sent.vacancies.map((row) => row.externalId)).toEqual(["15_2002"]);
        expect(sent.contacts).toHaveLength(1);
        expect(sent.ocrCache).toHaveLength(1);
        return {
          status: 200,
          data: { status: "ok", package: pkg({}), summary: summary(), serverTime: NOW.toISOString() },
        };
      }
      if (options.method === "POST" && options.url.endsWith("/images")) {
        uploaded = options.data;
        return { status: 200, data: { status: "ok", stored: 1 } };
      }
      throw new Error(`unexpected ${options.url}`);
    });
    await syncWithComputer(deps(repos, http), peerRow, {
      address: "192.168.1.5:51823",
      mode: "client-source",
    });
    expect(uploaded).toMatchObject({ images: [imageRow("phone-img", "phone-bytes")], total: 1 });
    expect(
      calls.some((entry) => entry.method === "GET" && entry.url.includes("/images")),
    ).toBe(false);
  });

  it("finishes missing image downloads on a retry after a failed image batch", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    const serverInventory = {
      vacancies: [
        {
          externalId: "15_1001",
          lastSeenAt: "2026-12-10T10:00:00.000Z",
          contentHash: "hash-15_1001",
          removedAt: null,
        },
      ],
      images: ["pc-img"],
      ocr: [{ imageHash: "pc-img", engine: "engine-a", valid: true, attempts: 1 }],
      ownerUpdatedAt: null,
    };
    const serverReply = pkg({
      vacancies: [vacancyRow("15_1001")],
      contacts: [contactRow("15_1001", "pc-img")],
      ocrCache: [ocrRow("pc-img")],
    });
    let failImages = true;
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: serverInventory,
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/exchange")) {
        return {
          status: 200,
          data: { status: "ok", package: serverReply, summary: summary(), serverTime: NOW.toISOString() },
        };
      }
      if (options.url.endsWith("/progress")) return { status: 200, data: { status: "ok" } };
      if (options.url.endsWith("/receipt")) return { status: 200, data: { status: "ok", report: null } };
      if (options.url.endsWith("/status")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            serverTime: NOW.toISOString(),
            phase: "waiting-phone",
            progress: null,
            peerProgress: null,
          },
        };
      }
      if (options.url.includes("/images?hashes=")) {
        if (failImages) throw new Error("connection reset");
        return { status: 200, data: { images: [imageRow("pc-img", "pc-bytes")] } };
      }
      throw new Error(`unexpected ${options.url}`);
    });

    await expect(
      syncWithComputer(deps(repos, http), peerRow, { address: "192.168.1.5:51823" }),
    ).rejects.toThrow(/Компьютер не отвечает/);
    expect((await repos.deviceSync.readInventory()).images).toEqual([]);
    expect((await repos.deviceSync.listDevices())[0]?.lastSyncAt).toBeNull();

    failImages = false;
    await syncWithComputer(deps(repos, http), peerRow, { address: "192.168.1.5:51823" });
    expect((await repos.deviceSync.readInventory()).images).toEqual(["pc-img"]);
  });

  it("asks for server images in batches of a hundred", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    const contacts = Array.from({ length: 101 }, (_, index) =>
      contactRow("15_1001", `img-${index}`),
    );
    contacts.forEach((row, index) => {
      row.position = index;
    });
    const serverReply = pkg({ vacancies: [vacancyRow("15_1001")], contacts });
    const serverInventory = {
      ...emptyInventory,
      images: contacts.map((row) => row.imageHash),
    };
    const requested: string[][] = [];
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: serverInventory,
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/exchange")) {
        return {
          status: 200,
          data: { status: "ok", package: serverReply, summary: summary(), serverTime: NOW.toISOString() },
        };
      }
      if (options.method === "GET" && options.url.includes("/images?hashes=")) {
        const hashes = decodeURIComponent(options.url.split("hashes=")[1] ?? "").split(",");
        requested.push(hashes);
        return {
          status: 200,
          data: { images: hashes.map((hash) => imageRow(hash, `bytes-${hash}`)) },
        };
      }
      throw new Error(`unexpected ${options.url}`);
    });
    const outcome = await syncWithComputer(deps(repos, http), peerRow, {
      address: "192.168.1.5:51823",
    });
    expect(requested.map((batch) => batch.length)).toEqual([100, 1]);
    expect(outcome.applied.images).toBe(101);
    expect((await repos.deviceSync.readInventory()).images).toHaveLength(101);
  });
});

describe("syncWithComputer protocol 3", () => {
  const serverReport = (overrides: Record<string, unknown> = {}) => ({
    completedAt: NOW.toISOString(),
    durationMs: 4200,
    toPhone: summary({ stubs: 1, state: 1 }),
    toDesktop: summary({ state: 2 }),
    warning: null,
    error: null,
    lost: false,
    ...overrides,
  });

  function happyHandler(overrides: { report?: unknown; receiptStatus?: number } = {}) {
    return (options: RequestOptions): FakeResponse => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: emptyInventory,
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.url.endsWith("/progress")) return { status: 200, data: { status: "ok" } };
      if (options.url.endsWith("/status")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            serverTime: NOW.toISOString(),
            phase: "waiting-phone",
            progress: null,
            peerProgress: null,
          },
        };
      }
      if (options.url.endsWith("/receipt")) {
        return {
          status: overrides.receiptStatus ?? 200,
          data: { status: "ok", report: overrides.report ?? serverReport() },
        };
      }
      return {
        status: 200,
        data: {
          status: "ok",
          package: pkg({
            stubs: [stub("15_1001")],
            state: [{ externalId: "15_1001", status: "favorite", note: null, updatedAt: "2026-12-21T10:00:00.000Z" }],
          }),
          summary: summary({ state: 2 }),
          serverTime: NOW.toISOString(),
        },
      };
    };
  }

  it("reports every stage to the screen and the computer and stores the returned report", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    const { http, calls } = fakeHttp(happyHandler());
    const progress: SyncProgress[] = [];
    const outcome = await syncWithComputer(
      deps(repos, http, { onProgress: (step) => progress.push(step) }),
      peerRow,
      { address: "192.168.1.5:51823" },
    );
    expect(progress).toEqual([
      { stage: "inventory", done: 0, total: 1 },
      { stage: "inventory", done: 1, total: 1 },
      { stage: "exchange", done: 0, total: 1 },
      { stage: "exchange", done: 1, total: 1 },
      { stage: "apply", done: 0, total: 1 },
      { stage: "apply", done: 1, total: 1 },
    ]);
    const progressBodies = calls
      .filter((entry) => entry.url.endsWith("/progress"))
      .map((entry) => entry.data as Record<string, unknown>);
    const meta = { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION };
    expect(progressBodies).toContainEqual({ ...meta, stage: "inventory", done: 1, total: 1 });
    expect(progressBodies).toContainEqual({ ...meta, stage: "exchange", done: 0, total: 1 });
    expect(progressBodies).toContainEqual({ ...meta, stage: "apply", done: 0, total: 1 });
    expect(progressBodies).toContainEqual({ ...meta, stage: "apply", done: 1, total: 1 });

    const receipt = calls.find((entry) => entry.url.endsWith("/receipt"));
    expect(receipt?.data).toEqual({
      ...meta,
      ok: true,
      summary: summary({ stubs: 1, state: 1 }),
      error: null,
      durationMs: 0,
    });
    expect(outcome.report).toEqual(serverReport());
    expect(outcome.report.toDesktop).toEqual(summary({ state: 2 }));
  });

  it("keeps the computer's lost timer alive while a long local step runs", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const baseHandler = happyHandler();
    let statusCalls = 0;
    const { http } = fakeHttp(async (options) => {
      if (options.url.endsWith("/inventory")) {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      if (options.url.endsWith("/status")) statusCalls += 1;
      return baseHandler(options);
    });
    await syncWithComputer(deps(repos, http, { heartbeatMs: 5 }), peerRow, {
      address: "192.168.1.5:51823",
    });
    expect(statusCalls).toBeGreaterThan(0);
    const settled = statusCalls;
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(statusCalls).toBe(settled);
  });

  it("polls the computer's status during a slow exchange and reports its activity", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const pending: { release?: () => void } = {};
    const gate = new Promise<void>((resolve) => {
      pending.release = resolve;
    });
    const baseHandler = happyHandler();
    const { http } = fakeHttp(async (options) => {
      if (options.url.endsWith("/exchange")) {
        await gate;
        return baseHandler(options);
      }
      if (options.url.endsWith("/status")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            serverTime: NOW.toISOString(),
            phase: "receiving",
            progress: null,
            peerProgress: null,
          },
        };
      }
      return baseHandler(options);
    });
    const activities: ({ phase: string; progress: SyncProgress | null } | null)[] = [];
    const running = syncWithComputer(
      deps(repos, http, {
        statusPollMs: 5,
        onPeerActivity: (activity) => activities.push(activity),
      }),
      peerRow,
      { address: "192.168.1.5:51823" },
    );
    setTimeout(() => pending.release?.(), 40);
    await running;
    expect(activities).toContainEqual({ phase: "receiving", progress: null });
    expect(activities.at(-1)).toBeNull();
  });

  it("retries the receipt once after a transport failure and still returns the report", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const baseHandler = happyHandler();
    let receipts = 0;
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/receipt")) {
        receipts += 1;
        if (receipts === 1) throw new Error("ECONNRESET");
      }
      return baseHandler(options);
    });
    const outcome = await syncWithComputer(
      deps(repos, http, { sleep: async () => {} }),
      peerRow,
      { address: "192.168.1.5:51823" },
    );
    expect(receipts).toBe(2);
    expect(outcome.report.toPhone).toEqual(summary({ stubs: 1, state: 1 }));
  });

  it("falls back to its own report when the receipt answer carries none", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const baseHandler = happyHandler({ report: null });
    const { http } = fakeHttp(baseHandler);
    const outcome = await syncWithComputer(deps(repos, http), peerRow, {
      address: "192.168.1.5:51823",
    });
    expect(outcome.report).toMatchObject({
      toPhone: summary({ stubs: 1, state: 1 }),
      toDesktop: summary({ state: 2 }),
      error: null,
      lost: false,
    });
  });

  it("keeps reporting live progress while a repository call is blocked by the sync", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "http://192.168.1.5:51823", NOW);
    const baseHandler = happyHandler();
    let blockListDevices = false;
    let exchangeReached!: () => void;
    const reached = new Promise<void>((resolve) => {
      exchangeReached = resolve;
    });
    let releaseExchange!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseExchange = resolve;
    });
    const { http } = fakeHttp(async (options) => {
      if (options.url.endsWith("/inventory")) {
        blockListDevices = true;
        return baseHandler(options);
      }
      if (options.url.endsWith("/exchange")) {
        exchangeReached();
        await gate;
        return baseHandler(options);
      }
      return baseHandler(options);
    });
    const blockedRepos = {
      ...repos,
      deviceSync: {
        ...repos.deviceSync,
        listDevices: async () => {
          if (blockListDevices) return new Promise<never>(() => {});
          return repos.deviceSync.listDevices();
        },
      },
    };
    const bridge = createDeviceSyncGuestBridge({
      repositories: blockedRepos,
      http,
      discover: async () => [],
      now: () => NOW,
    });
    await bridge.state();
    const running = bridge.sync("merge");
    await reached;
    const live = await Promise.race([
      bridge.state(),
      new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 100)),
    ]);
    expect(live).not.toBe("hung");
    if (live !== "hung") {
      expect(live.syncing).toBe(true);
      expect(live.progress).toEqual({ stage: "exchange", done: 0, total: 1 });
    }
    blockListDevices = false;
    releaseExchange();
    const finished = await running;
    expect(finished.syncing).toBe(false);
    expect(finished.result).toEqual(serverReport());
  });

  it("turns a lost session refusal into a human retry message", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    const baseHandler = happyHandler();
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/inventory")) {
        return {
          status: 200,
          data: {
            protocol: DEVICE_SYNC_PROTOCOL,
            schemaVersion: SCHEMA_VERSION,
            inventory: { ...emptyInventory, images: ["img-a"] },
            serverTime: NOW.toISOString(),
          },
        };
      }
      if (options.method === "GET" && options.url.includes("/images?")) {
        return { status: 409, data: { error: "Синхронизация не идёт: сессия уже закрыта" } };
      }
      return baseHandler(options);
    });
    await expect(
      syncWithComputer(deps(repos, http), peerRow, { address: "192.168.1.5:51823" }),
    ).rejects.toThrow("Связь с компьютером прервалась — нажмите «Синхронизировать» ещё раз");
  });

  it("sends a failure receipt when the sync breaks after the exchange", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    const baseHandler = happyHandler();
    const receipts: Record<string, unknown>[] = [];
    const { http } = fakeHttp((options) => {
      if (options.url.endsWith("/receipt")) {
        receipts.push(options.data as Record<string, unknown>);
        return { status: 200, data: { status: "ok", report: null } };
      }
      if (options.url.endsWith("/exchange")) {
        return { status: 200, data: { status: "ok", package: { broken: true }, summary: summary(), serverTime: NOW.toISOString() } };
      }
      return baseHandler(options);
    });
    await expect(
      syncWithComputer(deps(repos, http), peerRow, { address: "192.168.1.5:51823" }),
    ).rejects.toThrow(/непонятные данные/);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ ok: false, summary: EMPTY_SUMMARY });
    expect(String(receipts[0]?.error)).toContain("непонятные данные");
  });

  it("guest bridge persists the last report so a fresh bridge shows it", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "192.168.1.5:51823", NOW);
    const { http } = fakeHttp(happyHandler());
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http,
      discover: async () => [],
      now: () => NOW,
    });
    const synced = await bridge.sync("merge");
    expect(synced.result).toEqual(serverReport());
    expect(synced.lastReport).toEqual(serverReport());

    const fresh = createDeviceSyncGuestBridge({
      repositories: repos,
      http,
      discover: async () => [],
      now: () => NOW,
    });
    expect((await fresh.state()).lastReport).toEqual(serverReport());
  });

  it("drops the pairing on «не спарено», clears stale discoveries and keeps the saved address prefilled", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "http://192.168.1.5:51823", NOW);
    const { http } = fakeHttp(() => ({
      status: 403,
      data: { error: "Устройство не спарено" },
    }));
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http,
      discover: async () => [
        { address: "192.168.1.5", port: 65427, name: "PC", protocol: 3, id: "other-pc" },
      ],
      now: () => NOW,
    });
    expect((await bridge.discover()).discovered).toHaveLength(1);
    const after = await bridge.sync("merge");
    expect(after.paired).toBeNull();
    expect(after.discovered).toEqual([]);
    expect(after.prefillAddress).toBe("http://192.168.1.5:51823");
    expect(after.message).toBe(
      "Компьютер больше не узнаёт этот телефон — введите новый код с компьютера",
    );
    expect(after.messageTone).toBe("error");
    expect(await repos.deviceSync.listDevices()).toEqual([]);
    expect(await repos.settings.get("sync-address:pc-1")).toBe("http://192.168.1.5:51823");

    const paired = await (async () => {
      const { http: pairHttp } = fakeHttp((options) => {
        if (options.url.endsWith("/pair")) {
          return { status: 200, data: { token: "secret-token", device: PC, serverTime: NOW.toISOString() } };
        }
        return happyHandler()(options);
      });
      const again = createDeviceSyncGuestBridge({
        repositories: repos,
        http: pairHttp,
        discover: async () => [],
        now: () => NOW,
      });
      return again.pair("192.168.1.5:51823", "482913");
    })();
    expect(paired.prefillAddress).toBeNull();
    expect(paired.message).toBeNull();
    expect(paired.messageTone).toBeNull();
  });

  it("retries once through discovery when the saved address stopped answering", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "http://192.168.1.5:51823", NOW);
    const baseHandler = happyHandler();
    const { http, calls } = fakeHttp((options) => {
      if (options.url.includes("192.168.1.5:51823")) throw new Error("ECONNREFUSED");
      return baseHandler(options);
    });
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http,
      discover: async () => [{ address: "192.168.1.5", port: 52000, name: "PC", protocol: 3, id: "pc-1" }],
      now: () => NOW,
    });
    const synced = await bridge.sync("merge");
    expect(synced.message).toBeNull();
    expect(synced.result).toEqual(serverReport());
    expect(await repos.settings.get("sync-address:pc-1")).toBe("http://192.168.1.5:52000");
    expect(calls.some((entry) => entry.url.includes(":52000/device-sync/v1/inventory"))).toBe(true);
  });

  it("keeps the original failure when discovery finds no new address for the paired computer", async () => {
    const { repos } = await openPhone();
    const peerRow = peer();
    await repos.deviceSync.saveDevice(peerRow);
    await repos.settings.set("sync-address:pc-1", "http://192.168.1.5:51823", NOW);
    const { http } = fakeHttp(() => {
      throw new Error("ECONNREFUSED");
    });
    const bridge = createDeviceSyncGuestBridge({
      repositories: repos,
      http,
      discover: async () => [{ address: "192.168.1.5", port: 52000, name: "PC", protocol: 3, id: "other-pc" }],
      now: () => NOW,
    });
    const failed = await bridge.sync("merge");
    expect(failed.result).toBeNull();
    expect(failed.message).toBe(
      "Компьютер не отвечает — проверьте, что на нём открыт экран «Синхронизация» и оба устройства в одной сети Wi-Fi.",
    );
    expect(failed.paired).not.toBeNull();
    expect(await repos.settings.get("sync-address:pc-1")).toBe("http://192.168.1.5:51823");
  });
});
