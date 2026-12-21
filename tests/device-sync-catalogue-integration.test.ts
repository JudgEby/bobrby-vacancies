import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { migrateCapacitorDatabase } from "../adapters/capacitor/migrations";
import { createCapacitorRepositories } from "../adapters/capacitor/repositories";
import {
  pairWithComputer,
  syncWithComputer,
  type DeviceSyncHttp,
} from "../adapters/capacitor/device-sync-client";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import {
  DEVICE_SYNC_PROTOCOL,
  type ApplySummary,
  type ContactRow,
  type DeviceInfo,
  type OcrCacheRow,
  type OwnerPackage,
  type VacancyRow,
} from "../core/domain/device-sync";
import { startDeviceSyncServer } from "../electron/device-sync-server";
import { createTestDatabase, type TestDatabase } from "./helpers/database";
import { createNodeDriver } from "./helpers/sqlite-node-driver";
import { createTempStorage } from "./helpers/temp-storage";

const NOW = new Date("2026-12-21T12:00:00.000Z");
const PC: DeviceInfo = { id: "pc-1", name: "PC", platform: "desktop" };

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

function vacancyRow(externalId: string, title = "Продавец"): VacancyRow {
  return {
    externalId,
    url: `https://bobr.by/job/vacancy/${externalId}.html`,
    title,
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

function nodeHttp(): DeviceSyncHttp {
  return {
    request(options) {
      return new Promise((resolve, reject) => {
        const payload = options.data === undefined ? null : JSON.stringify(options.data);
        const url = new URL(options.url);
        const req = http.request(
          {
            hostname: url.hostname,
            port: url.port,
            path: `${url.pathname}${url.search}`,
            method: options.method,
            headers: {
              ...(payload === null
                ? {}
                : {
                    "content-type": "application/json",
                    "content-length": Buffer.byteLength(payload),
                  }),
              ...options.headers,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              const raw = Buffer.concat(chunks).toString("utf8");
              let data: unknown = {};
              try {
                data = raw === "" ? {} : JSON.parse(raw);
              } catch {
                data = { raw };
              }
              resolve({ status: res.statusCode ?? 0, data });
            });
          },
        );
        req.on("error", reject);
        if (payload !== null) req.write(payload);
        req.end();
      });
    },
  };
}

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function openPhone() {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-sync-integration-"));
  const file = join(dir, "databases", "app.db");
  mkdirSync(join(dir, "databases"), { recursive: true });
  const driver = createNodeDriver(file);
  await migrateCapacitorDatabase(driver, createTempStorage(file));
  cleanups.push(() => {
    driver.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  return createCapacitorRepositories(driver);
}

function openDesktop(): { test: TestDatabase; repos: ReturnType<typeof createDesktopRepositories> } {
  const test = createTestDatabase();
  return { test, repos: createDesktopRepositories(test.db) };
}

describe("device sync catalogue end to end over HTTP", () => {
  it("a fresh phone receives only the missing catalogue, and a repeat transfers nothing", async () => {
    const desktop = openDesktop();
    await desktop.repos.deviceSync.applyOwnerPackage(
      pkg({
        vacancies: [vacancyRow("15_1001")],
        contacts: [contactRow("15_1001", "img-1")],
        ocrCache: [ocrRow("img-1")],
      }),
      NOW,
    );
    await desktop.repos.deviceSync.applyImages([imageRow("img-1", "png-1")], NOW);
    const server = await startDeviceSyncServer({
      repositories: desktop.repos,
      device: PC,
      bind: "127.0.0.1",
      port: 0,
      now: () => NOW,
    });
    cleanups.push(async () => {
      await server.close();
      desktop.test.close();
    });

    const phoneRepos = await openPhone();
    const httpClient = nodeHttp();
    const paired = await pairWithComputer(
      { repositories: phoneRepos, http: httpClient, now: () => NOW, makeId: () => "phone-uuid" },
      server.url,
      server.code,
    );
    const phoneDeps = {
      repositories: phoneRepos,
      http: httpClient,
      now: () => NOW,
      makeId: () => "phone-uuid",
    };

    const first = await syncWithComputer(phoneDeps, paired, { address: server.url });
    expect(first.applied).toMatchObject({ vacancies: 1, contacts: 1, ocr: 1, images: 1 });

    const phoneInventory = await phoneRepos.deviceSync.readInventory();
    const desktopInventory = await desktop.repos.deviceSync.readInventory();
    expect(phoneInventory).toEqual(desktopInventory);
    expect(phoneInventory.vacancies).toEqual([
      {
        externalId: "15_1001",
        lastSeenAt: "2026-12-10T10:00:00.000Z",
        contentHash: "hash-15_1001",
        removedAt: null,
      },
    ]);
    expect(phoneInventory.images).toEqual(["img-1"]);
    expect(phoneInventory.ocr).toEqual([
      { imageHash: "img-1", engine: "engine-a", valid: true, attempts: 1 },
    ]);
    const card = (await phoneRepos.vacancies.list("all", NOW)).find(
      (row) => row.externalId === "15_1001",
    );
    expect(card).toMatchObject({ title: "Продавец", descriptionText: "Описание" });
    expect(card?.contacts[0]).toMatchObject({ value: "80291234567", valid: true });
    expect(await phoneRepos.ocr.readCache("engine-a")).toEqual([
      { imageHash: "img-1", kind: "phone", text: "8 029 123-45-67" },
    ]);
    expect(await phoneRepos.deviceSync.getImages(["img-1"])).toEqual([
      imageRow("img-1", "png-1"),
    ]);

    const second = await syncWithComputer(phoneDeps, paired, { address: server.url });
    expect(second.applied).toEqual(EMPTY_SUMMARY);
    expect(await phoneRepos.deviceSync.readInventory()).toEqual(
      await desktop.repos.deviceSync.readInventory(),
    );
  });

  it("a vacancy and an image made on the phone reach the desktop on the next sync", async () => {
    const desktop = openDesktop();
    await desktop.repos.deviceSync.applyOwnerPackage(pkg({ vacancies: [vacancyRow("15_1001")] }), NOW);
    const server = await startDeviceSyncServer({
      repositories: desktop.repos,
      device: PC,
      bind: "127.0.0.1",
      port: 0,
      now: () => NOW,
    });
    cleanups.push(async () => {
      await server.close();
      desktop.test.close();
    });

    const phoneRepos = await openPhone();
    await phoneRepos.deviceSync.applyOwnerPackage(
      pkg({
        device: { id: "phone-1", name: "realme", platform: "android" },
        vacancies: [vacancyRow("15_2002", "Кассир")],
        contacts: [contactRow("15_2002", "img-2")],
        ocrCache: [ocrRow("img-2")],
      }),
      NOW,
    );
    await phoneRepos.deviceSync.applyImages([imageRow("img-2", "png-2")], NOW);
    const httpClient = nodeHttp();
    const paired = await pairWithComputer(
      { repositories: phoneRepos, http: httpClient, now: () => NOW, makeId: () => "phone-uuid" },
      server.url,
      server.code,
    );

    const outcome = await syncWithComputer(
      { repositories: phoneRepos, http: httpClient, now: () => NOW },
      paired,
      { address: server.url },
    );
    expect(outcome.applied).toMatchObject({ vacancies: 1 });
    const desktopInventory = await desktop.repos.deviceSync.readInventory();
    expect(desktopInventory.vacancies.map((row) => row.externalId).sort()).toEqual([
      "15_1001",
      "15_2002",
    ]);
    expect(desktopInventory.images).toEqual(["img-2"]);
    const titles = (await desktop.repos.vacancies.list("all", NOW))
      .map((row) => row.title)
      .sort();
    expect(titles).toEqual(["Кассир", "Продавец"]);
  });
});
