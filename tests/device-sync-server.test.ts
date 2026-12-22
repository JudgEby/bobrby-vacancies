import http from "node:http";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

import { createDesktopDeviceSyncRepository } from "../adapters/desktop/device-sync";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import {
  DEVICE_SYNC_PROTOCOL,
  emptySummary,
  type ContactRow,
  type DeviceInfo,
  type OcrCacheRow,
  type OwnerPackage,
  type SyncReport,
  type VacancyRow,
} from "../core/domain/device-sync";
import { SCHEMA_VERSION } from "../lib/migrations";
import {
  startDeviceSyncServer,
  type DeviceSyncServer,
} from "../electron/device-sync-server";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const PC: DeviceInfo = { id: "pc-1", name: "PC", platform: "desktop" };
const PHONE: DeviceInfo = { id: "phone-1", name: "realme", platform: "android" };

const servers: DeviceSyncServer[] = [];
const dbs: TestDatabase[] = [];

afterEach(async () => {
  while (servers.length > 0) await servers.pop()?.close();
  while (dbs.length > 0) dbs.pop()?.close();
});

function freshDesktop(): { test: TestDatabase; repos: ReturnType<typeof createDesktopRepositories> } {
  const test = createTestDatabase();
  dbs.push(test);
  return { test, repos: createDesktopRepositories(test.db) };
}

async function startServer(
  repos: ReturnType<typeof createDesktopRepositories>,
  overrides: { now?: () => Date; replaceTimeoutMs?: number; lostTimeoutMs?: number } = {},
): Promise<DeviceSyncServer> {
  const server = await startDeviceSyncServer({
    repositories: repos,
    device: PC,
    bind: "127.0.0.1",
    port: 0,
    now: overrides.now,
    replaceTimeoutMs: overrides.replaceTimeoutMs,
    lostTimeoutMs: overrides.lostTimeoutMs,
  });
  servers.push(server);
  return server;
}

interface Reply {
  status: number;
  body: Record<string, unknown>;
}

function request(
  server: DeviceSyncServer,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = options.body === undefined ? null : JSON.stringify(options.body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port: server.port,
        method,
        path: `/device-sync/v1${path}`,
        headers: {
          ...(payload === null
            ? {}
            : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }),
          ...(options.token === undefined ? {} : { authorization: `Bearer ${options.token}` }),
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let body: Record<string, unknown> = {};
          try {
            body = raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>);
          } catch {
            body = { raw };
          }
          resolve({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on("error", reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

const meta = { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION };

async function pair(server: DeviceSyncServer): Promise<string> {
  const reply = await request(server, "POST", "/pair", {
    body: { ...meta, code: server.code, device: PHONE },
  });
  expect(reply.status).toBe(200);
  return String(reply.body.token);
}

function phonePackage(parts: Partial<OwnerPackage> = {}): OwnerPackage {
  return {
    protocol: DEVICE_SYNC_PROTOCOL,
    device: PHONE,
    generatedAt: "2026-12-21T12:00:00.000Z",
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

const stub = (externalId: string) => ({
  externalId,
  url: `https://bobr.by/job/vacancy/${externalId}.html`,
  title: "Продавец",
  company: "ООО Тест",
  unp: "100000000",
  salaryRaw: null,
  city: "Бобруйск",
  publishedRaw: "9 декабря 15:26",
  publishedAt: "2026-12-09T12:26:00.000Z",
  firstSeenAt: "2026-12-10T10:00:00.000Z",
  lastSeenAt: "2026-12-10T10:00:00.000Z",
});

const stateRow = (externalId: string, status: "favorite" | "responded" | "none", updatedAt: string) => ({
  externalId,
  status,
  note: null,
  updatedAt,
});

const NOW = new Date("2026-12-21T12:00:00.000Z");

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

const knownInventory = (externalId: string, imageHash: string) => ({
  vacancies: [
    {
      externalId,
      lastSeenAt: "2026-12-10T10:00:00.000Z",
      contentHash: `hash-${externalId}`,
      removedAt: null,
    },
  ],
  images: [imageHash],
  ocr: [{ imageHash, engine: "engine-a", valid: true, attempts: 1 }],
  ownerUpdatedAt: null,
});

describe("device sync receiver", () => {
  it("answers ping with the app, protocol, schema, device and whether pairing is open", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    const reply = await request(server, "GET", "/ping");
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual({
      app: "bobrby-vacancies",
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      device: PC,
      pairingOpen: true,
      serverTime: expect.any(String),
    });
  });

  it("pairs with the right code and stores the device with a token hash", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    const reply = await request(server, "POST", "/pair", {
      body: { ...meta, code: server.code, device: PHONE },
    });
    expect(reply.status).toBe(200);
    expect(typeof reply.body.token).toBe("string");
    expect(reply.body.device).toEqual(PC);
    expect(reply.body.serverTime).toEqual(expect.any(String));

    const devices = await repos.deviceSync.listDevices();
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ id: PHONE.id, name: PHONE.name, platform: PHONE.platform, lastSyncAt: null });
    expect(devices[0]?.tokenHash).not.toBe(reply.body.token);
  });

  it("refuses a wrong code and closes pairing after five failures", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await request(server, "POST", "/pair", {
        body: { ...meta, code: "000000", device: PHONE },
      });
      expect(wrong.status).toBe(403);
      expect(String(wrong.body.error)).toContain("проверьте код на компьютере");
      expect(String(wrong.body.error)).not.toContain("заново");
    }
    const right = await request(server, "POST", "/pair", {
      body: { ...meta, code: server.code, device: PHONE },
    });
    expect(right.status).toBe(403);
    expect(await repos.deviceSync.listDevices()).toEqual([]);
  });

  it("expires the code after its time", async () => {
    let current = new Date("2026-12-21T12:00:00.000Z");
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => current });
    current = new Date("2026-12-21T12:06:00.000Z");
    const reply = await request(server, "POST", "/pair", {
      body: { ...meta, code: server.code, device: PHONE },
    });
    expect(reply.status).toBe(403);
    expect((await request(server, "GET", "/ping")).body.pairingOpen).toBe(false);
  });

  it("requires the token on inventory and exchange", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    expect((await request(server, "POST", "/inventory", { body: { ...meta } })).status).toBe(401);
    expect(
      (await request(server, "POST", "/inventory", { token: "bad", body: { ...meta } })).status,
    ).toBe(403);
    const token = await pair(server);
    expect(
      (await request(server, "POST", "/inventory", { token, body: { ...meta, inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null } } })).status,
    ).toBe(200);
  });

  it("merges the two owner layers both ways, is idempotent and stamps the last sync", async () => {
    const now = new Date("2026-12-21T12:00:00.000Z");
    const { repos } = freshDesktop();
    await repos.deviceSync.applyOwnerPackage(
      phonePackage({
        device: PC,
        stubs: [stub("15_1001")],
        state: [stateRow("15_1001", "favorite", "2026-12-21T10:00:00.000Z")],
      }),
      now,
    );
    const server = await startServer(repos, { now: () => now });
    const token = await pair(server);

    const inventory = { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null };
    const first = await request(server, "POST", "/inventory", {
      token,
      body: { ...meta, inventory },
    });
    expect(first.status).toBe(200);
    expect((first.body.inventory as { vacancies: { externalId: string }[] }).vacancies.map((row) => row.externalId)).toEqual(["15_1001"]);

    const exchangeBody = {
      ...meta,
      mode: "merge",
      inventory,
      package: phonePackage({
        stubs: [stub("15_2002")],
        state: [stateRow("15_2002", "responded", "2026-12-21T10:05:00.000Z")],
      }),
    };
    const reply = await request(server, "POST", "/exchange", { token, body: exchangeBody });
    expect(reply.status).toBe(200);
    expect(reply.body.summary).toEqual({
      stubs: 1,
      vacancies: 0,
      contacts: 0,
      images: 0,
      ocr: 0,
      state: 1,
      hidden: 0,
      tags: 0,
      links: 0,
      dropped: 0,
    });
    const answer = reply.body.package as OwnerPackage;
    expect(answer.state.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);
    expect(answer.stubs.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);

    const own = await repos.deviceSync.buildOwnerPackage({ device: PC, onlyStubs: [], now });
    expect(own.state.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);

    const second = await request(server, "POST", "/exchange", { token, body: exchangeBody });
    expect(second.body.summary).toEqual({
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
    });

    const devices = await repos.deviceSync.listDevices();
    expect(devices[0]?.lastSyncAt).toBe(now.toISOString());
  });

  it("refuses a peer with another protocol or schema version", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    const badPair = await request(server, "POST", "/pair", {
      body: { protocol: 99, schemaVersion: SCHEMA_VERSION, code: server.code, device: PHONE },
    });
    expect(badPair.status).toBe(409);
    expect(String(badPair.body.error)).toMatch(/Обновите приложение/);

    const token = await pair(server);
    const badExchange = await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, schemaVersion: 99, mode: "merge", inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, package: phonePackage() },
    });
    expect(badExchange.status).toBe(409);
  });

  it("refuses a malformed package row with 400 instead of a server error", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    const token = await pair(server);
    const broken = phonePackage({
      state: [{ externalId: "15_1001", status: "favorite", note: null } as never],
    });
    const reply = await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, package: broken },
    });
    expect(reply.status).toBe(400);
    expect(String(reply.body.error)).toMatch(/state\.updatedAt/);

    const badEntity = phonePackage({
      tombstones: [{ entity: "nonsense", key: "x", deletedAt: "2026-12-21T10:00:00.000Z" } as never],
    });
    const second = await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null }, package: badEntity },
    });
    expect(second.status).toBe(400);
  });

  it("server-source returns the desktop package and ignores the phone's rows", async () => {
    const now = new Date("2026-12-21T12:00:00.000Z");
    const { repos } = freshDesktop();
    await repos.deviceSync.applyOwnerPackage(
      phonePackage({
        device: PC,
        stubs: [stub("15_1001")],
        state: [stateRow("15_1001", "favorite", "2026-12-21T10:00:00.000Z")],
      }),
      now,
    );
    const server = await startServer(repos, { now: () => now });
    const token = await pair(server);
    const reply = await request(server, "POST", "/exchange", {
      token,
      body: {
        ...meta,
        mode: "server-source",
        inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
        package: phonePackage({
          stubs: [stub("15_9999")],
          state: [stateRow("15_9999", "favorite", "2026-12-21T10:00:00.000Z")],
        }),
      },
    });
    expect(reply.status).toBe(200);
    expect((reply.body.package as OwnerPackage).state.map((row) => row.externalId)).toEqual(["15_1001"]);
    const own = await repos.deviceSync.buildOwnerPackage({ device: PC, onlyStubs: [], now });
    expect(own.state.map((row) => row.externalId)).toEqual(["15_1001"]);
  });

  it("client-source waits for the desktop answer, refuses on decline and replaces on accept", async () => {
    const now = new Date("2026-12-21T12:00:00.000Z");
    const { repos } = freshDesktop();
    await repos.deviceSync.applyOwnerPackage(
      phonePackage({
        device: PC,
        stubs: [stub("15_1001")],
        state: [stateRow("15_1001", "favorite", "2026-12-21T10:00:00.000Z")],
      }),
      now,
    );
    const server = await startServer(repos, { now: () => now });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);

    const body = {
      ...meta,
      mode: "client-source",
      inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
      package: phonePackage({
        stubs: [stub("15_2002")],
        state: [stateRow("15_2002", "responded", "2026-12-21T10:05:00.000Z")],
      }),
    };

    const pending = await request(server, "POST", "/exchange", { token, body });
    expect(pending.status).toBe(202);
    expect(pending.body).toEqual({ status: "awaiting-confirmation" });
    expect(events).toContainEqual({
      kind: "pending-replace",
      deviceId: PHONE.id,
      deviceName: PHONE.name,
    });

    server.answerReplace(false);
    const declined = await request(server, "POST", "/exchange", { token, body });
    expect(declined.status).toBe(403);
    let own = await repos.deviceSync.buildOwnerPackage({ device: PC, onlyStubs: [], now });
    expect(own.state.map((row) => row.externalId)).toEqual(["15_1001"]);

    const again = await request(server, "POST", "/exchange", { token, body });
    expect(again.status).toBe(202);
    server.answerReplace(true);
    const applied = await request(server, "POST", "/exchange", { token, body });
    expect(applied.status).toBe(200);
    own = await repos.deviceSync.buildOwnerPackage({ device: PC, onlyStubs: [], now });
    expect(own.state.map((row) => row.externalId)).toEqual(["15_2002"]);
  });

  it("gives up on a replace confirmation after the timeout", async () => {
    let current = new Date("2026-12-21T12:00:00.000Z");
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => current, replaceTimeoutMs: 60_000 });
    const token = await pair(server);
    const body = {
      ...meta,
      mode: "client-source",
      inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
      package: phonePackage(),
    };
    expect((await request(server, "POST", "/exchange", { token, body })).status).toBe(202);
    current = new Date("2026-12-21T12:01:01.000Z");
    const expired = await request(server, "POST", "/exchange", { token, body });
    expect(expired.status).toBe(408);
  });

  it("accepts a gzipped request and answers gzipped when asked", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    const body = gzipSync(Buffer.from(JSON.stringify({ ...meta, code: server.code, device: PHONE })));
    const answer = await new Promise<{ status: number; encoding: string | undefined; decoded: Record<string, unknown> }>(
      (resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: server.port,
            method: "POST",
            path: "/device-sync/v1/pair",
            headers: {
              "content-type": "application/json",
              "content-encoding": "gzip",
              "content-length": body.length,
              "accept-encoding": "gzip",
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => {
              const raw = Buffer.concat(chunks);
              const encoding = res.headers["content-encoding"];
              const text = encoding === "gzip" ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
              resolve({ status: res.statusCode ?? 0, encoding, decoded: JSON.parse(text) as Record<string, unknown> });
            });
          },
        );
        req.on("error", reject);
        req.end(body);
      },
    );
    expect(answer.status).toBe(200);
    expect(answer.encoding).toBe("gzip");
    expect(typeof answer.decoded.token).toBe("string");
  });

  it("transfers the catalogue to a phone that lacks it and sends nothing on a repeat", async () => {
    const { repos } = freshDesktop();
    await repos.deviceSync.applyOwnerPackage(
      phonePackage({
        device: PC,
        vacancies: [vacancyRow("15_1001")],
        contacts: [contactRow("15_1001", "img-1")],
        ocrCache: [ocrRow("img-1")],
      }),
      NOW,
    );
    await repos.deviceSync.applyImages([imageRow("img-1", "png-1")], NOW);
    const server = await startServer(repos, { now: () => NOW });
    const token = await pair(server);

    const first = await request(server, "POST", "/exchange", {
      token,
      body: {
        ...meta,
        mode: "merge",
        inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
        package: phonePackage(),
      },
    });
    expect(first.status).toBe(200);
    const reply = first.body.package as OwnerPackage;
    expect(reply.vacancies.map((row) => row.externalId)).toEqual(["15_1001"]);
    expect(reply.vacancies[0]?.descriptionText).toBe("Описание");
    expect(reply.contacts).toEqual([contactRow("15_1001", "img-1")]);
    expect(reply.ocrCache).toEqual([ocrRow("img-1")]);
    expect(reply.stubs).toEqual([]);

    const images = await request(server, "GET", "/images?hashes=img-1,missing", { token });
    expect(images.status).toBe(200);
    expect(images.body.images).toEqual([imageRow("img-1", "png-1")]);

    const second = await request(server, "POST", "/exchange", {
      token,
      body: {
        ...meta,
        mode: "merge",
        inventory: knownInventory("15_1001", "img-1"),
        package: phonePackage(),
      },
    });
    expect(second.status).toBe(200);
    const empty = second.body.package as OwnerPackage;
    expect(empty.vacancies).toEqual([]);
    expect(empty.contacts).toEqual([]);
    expect(empty.ocrCache).toEqual([]);
  });

  it("requires a token and limits image batches on both image endpoints", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    expect((await request(server, "GET", "/images?hashes=img-1")).status).toBe(401);
    expect(
      (await request(server, "POST", "/images", { body: { images: [] } })).status,
    ).toBe(401);
    const token = await pair(server);

    expect((await request(server, "GET", "/images", { token })).status).toBe(400);
    const tooMany = Array.from({ length: 101 }, (_, index) => `img-${index}`).join(",");
    expect((await request(server, "GET", `/images?hashes=${tooMany}`, { token })).status).toBe(413);
    expect((await request(server, "GET", "/images?hashes=img-1", { token })).status).toBe(409);
    expect(
      (await request(server, "POST", "/images", { token, body: { ...meta, images: [imageRow("img-1", "png-1")], total: 1 } }))
        .status,
    ).toBe(409);
    const started = await request(server, "POST", "/exchange", {
      token,
      body: {
        ...meta,
        mode: "merge",
        inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
        package: phonePackage(),
      },
    });
    expect(started.status).toBe(200);

    const uploaded = await request(server, "POST", "/images", {
      token,
      body: { ...meta, images: [imageRow("img-1", "png-1")], total: 1 },
    });
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.stored).toBe(1);
    expect((await repos.deviceSync.readInventory()).images).toEqual(["img-1"]);

    const repeat = await request(server, "POST", "/images", {
      token,
      body: { ...meta, images: [imageRow("img-1", "png-1")], total: 1 },
    });
    expect(repeat.body.stored).toBe(0);

    const tooBig = await request(server, "POST", "/images", {
      token,
      body: { ...meta, images: Array.from({ length: 101 }, (_, index) => imageRow(`img-${index}`, "x")) },
    });
    expect(tooBig.status).toBe(413);
  });

  it("server-source sends the full catalogue including stubs", async () => {
    const { repos } = freshDesktop();
    await repos.deviceSync.applyOwnerPackage(
      phonePackage({
        device: PC,
        stubs: [stub("15_3003")],
        vacancies: [vacancyRow("15_1001")],
        contacts: [contactRow("15_1001", "img-1")],
        ocrCache: [ocrRow("img-1")],
        state: [stateRow("15_3003", "favorite", "2026-12-21T10:00:00.000Z")],
      }),
      NOW,
    );
    const server = await startServer(repos, { now: () => NOW });
    const token = await pair(server);
    const reply = await request(server, "POST", "/exchange", {
      token,
      body: {
        ...meta,
        mode: "server-source",
        inventory: knownInventory("15_1001", "img-1"),
        package: phonePackage(),
      },
    });
    expect(reply.status).toBe(200);
    const pkg = reply.body.package as OwnerPackage;
    expect(pkg.vacancies.map((row) => row.externalId)).toEqual(["15_1001"]);
    expect(pkg.contacts).toHaveLength(1);
    expect(pkg.ocrCache).toHaveLength(1);
    expect(pkg.stubs.map((row) => row.externalId)).toEqual(["15_3003"]);
  });

  it("client-source replaces the desktop catalogue and then accepts the phone's images", async () => {
    const { repos } = freshDesktop();
    await repos.deviceSync.applyOwnerPackage(
      phonePackage({
        device: PC,
        vacancies: [vacancyRow("15_1001")],
        contacts: [contactRow("15_1001", "old-img")],
        ocrCache: [ocrRow("old-img")],
      }),
      NOW,
    );
    await repos.deviceSync.applyImages([imageRow("old-img", "old")], NOW);
    const server = await startServer(repos, { now: () => NOW });
    const token = await pair(server);
    const body = {
      ...meta,
      mode: "client-source",
      inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
      package: phonePackage({
        vacancies: [vacancyRow("15_2002")],
        contacts: [contactRow("15_2002", "new-img")],
        ocrCache: [ocrRow("new-img")],
      }),
    };
    const pending = await request(server, "POST", "/exchange", { token, body });
    expect(pending.status).toBe(202);
    server.answerReplace(true);
    const applied = await request(server, "POST", "/exchange", { token, body });
    expect(applied.status).toBe(200);

    const own = await repos.deviceSync.buildOwnerPackage({
      device: PC,
      onlyStubs: [],
      full: true,
      now: NOW,
    });
    expect(own.vacancies.map((row) => row.externalId)).toEqual(["15_2002"]);
    expect((await repos.deviceSync.readInventory()).images).toEqual([]);

    const uploaded = await request(server, "POST", "/images", {
      token,
      body: { ...meta, images: [imageRow("new-img", "new")], total: 1 },
    });
    expect(uploaded.status).toBe(200);
    expect((await repos.deviceSync.readInventory()).images).toEqual(["new-img"]);
  });

  it("reports progress of the exchange and of the received image batches", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    const reply = await request(server, "POST", "/exchange", {
      token,
      body: {
        ...meta,
        mode: "merge",
        inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
        package: phonePackage(),
      },
    });
    expect(reply.status).toBe(200);
    expect(events).toContainEqual({
      kind: "progress",
      deviceId: PHONE.id,
      progress: { stage: "exchange", done: 0, total: 1 },
    });
    expect(events).toContainEqual({
      kind: "progress",
      deviceId: PHONE.id,
      progress: { stage: "exchange", done: 1, total: 1 },
    });

    await request(server, "POST", "/images", {
      token,
      body: { ...meta, images: [imageRow("img-1", "a")], total: 2 },
    });
    await request(server, "POST", "/images", {
      token,
      body: { ...meta, images: [imageRow("img-2", "b")], total: 2 },
    });
    expect(events).toContainEqual({
      kind: "progress",
      deviceId: PHONE.id,
      progress: { stage: "upload", done: 1, total: 2 },
    });
    expect(events).toContainEqual({
      kind: "progress",
      deviceId: PHONE.id,
      progress: { stage: "upload", done: 2, total: 2 },
    });
  });

  it("stops listening after close", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos);
    const port = server.port;
    await server.close();
    servers.pop();
    const failed = await new Promise<boolean>((resolve) => {
      const req = http.get({ host: "127.0.0.1", port, path: "/device-sync/v1/ping" }, (res) => {
        res.resume();
        resolve(false);
      });
      req.on("error", () => resolve(true));
    });
    expect(failed).toBe(true);
  });
});

describe("device sync receiver protocol 3", () => {
  const EMPTY_INVENTORY = { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null };

  it("reports its phase and own work in /status and the phone's stage as peer progress", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);

    const reported = await request(server, "POST", "/progress", {
      token,
      body: { ...meta, stage: "exchange", done: 0, total: 1 },
    });
    expect(reported.status).toBe(200);
    expect(events).toContainEqual({
      kind: "peer-progress",
      deviceId: PHONE.id,
      progress: { stage: "exchange", done: 0, total: 1 },
    });

    await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    const status = await request(server, "GET", "/status", { token });
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      phase: "waiting-phone",
      progress: null,
      peerProgress: { stage: "exchange", done: 0, total: 1 },
    });
    expect(events.some((event) => (event as { kind: string }).kind === "done")).toBe(false);
  });

  it("emits done only after the receipt and combines both directions into one report", async () => {
    const { repos } = freshDesktop();
    await repos.deviceSync.applyOwnerPackage(
      phonePackage({
        device: PC,
        stubs: [stub("15_1001")],
        state: [stateRow("15_1001", "favorite", "2026-12-21T10:00:00.000Z")],
      }),
      NOW,
    );
    const server = await startServer(repos, { now: () => NOW });
    const events: { kind: string }[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    const reply = await request(server, "POST", "/exchange", {
      token,
      body: {
        ...meta,
        mode: "merge",
        inventory: EMPTY_INVENTORY,
        package: phonePackage({
          stubs: [stub("15_2002")],
          state: [stateRow("15_2002", "responded", "2026-12-21T10:05:00.000Z")],
        }),
      },
    });
    expect(reply.status).toBe(200);
    expect(events.some((event) => event.kind === "done")).toBe(false);

    const phoneApplied = { ...emptySummary(), vacancies: 1, contacts: 2, images: 3 };
    const receipt = await request(server, "POST", "/receipt", {
      token,
      body: { ...meta, ok: true, summary: phoneApplied, error: null, durationMs: 72000 },
    });
    expect(receipt.status).toBe(200);
    expect(receipt.body.report).toMatchObject({
      completedAt: NOW.toISOString(),
      durationMs: 72000,
      toPhone: phoneApplied,
      toDesktop: { stubs: 1, state: 1 },
      error: null,
      lost: false,
    });
    expect(events).toContainEqual({ kind: "done", deviceId: PHONE.id, report: receipt.body.report });
    const after = await request(server, "GET", "/status", { token });
    expect(after.body).toMatchObject({ phase: "done", progress: null, peerProgress: null });
  });

  it("server-source reports an empty desktop side and tracks the served images", async () => {
    const { repos } = freshDesktop();
    await repos.deviceSync.applyImages(
      [{ hash: "img-a", bytesBase64: Buffer.from("a").toString("base64") }],
      NOW,
    );
    const server = await startServer(repos, { now: () => NOW });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    const reply = await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "server-source", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    expect(reply.status).toBe(200);
    const image = await request(server, "GET", "/images?hashes=img-a", { token });
    expect(image.status).toBe(200);
    expect(events).toContainEqual({
      kind: "progress",
      deviceId: PHONE.id,
      progress: { stage: "download", done: 1, total: 1 },
    });
    const receipt = await request(server, "POST", "/receipt", {
      token,
      body: {
        ...meta,
        ok: true,
        summary: { ...emptySummary(), vacancies: 2, images: 1 },
        error: null,
        durationMs: 5000,
      },
    });
    const report = receipt.body.report as SyncReport;
    expect(report.toDesktop).toEqual(emptySummary());
    expect(report.toPhone).toMatchObject({ vacancies: 2, images: 1 });
  });

  it("reports a failed receipt with the phone's error and never emits done", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const events: { kind: string; message?: string }[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    const failed = await request(server, "POST", "/receipt", {
      token,
      body: { ...meta, ok: false, summary: emptySummary(), error: "Обрыв связи с картинками", durationMs: 4000 },
    });
    expect(failed.status).toBe(200);
    expect(events).toContainEqual({
      kind: "failed",
      deviceId: PHONE.id,
      message: "Обрыв связи с картинками",
    });
    expect(events.some((event) => event.kind === "done")).toBe(false);
  });

  it("drops a late progress report after done so it cannot leak into the next sync", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    await request(server, "POST", "/receipt", {
      token,
      body: { ...meta, ok: true, summary: emptySummary(), error: null, durationMs: 1000 },
    });
    const late = await request(server, "POST", "/progress", {
      token,
      body: { ...meta, stage: "apply", done: 0, total: 1 },
    });
    expect(late.status).toBe(200);
    const afterLate = await request(server, "GET", "/status", { token });
    expect(afterLate.body).toMatchObject({ phase: "done", peerProgress: null });
    expect(events.some((event) => (event as { kind: string }).kind === "peer-progress")).toBe(false);
    await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    const fresh = await request(server, "GET", "/status", { token });
    expect(fresh.body).toMatchObject({ phase: "waiting-phone", peerProgress: null });
  });

  it("reports a phone that stopped calling as lost after the timeout and stays open", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW, lostTimeoutMs: 60 });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    expect(server.isBusy()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(events).toContainEqual({ kind: "lost", deviceId: PHONE.id });
    expect(server.isBusy()).toBe(false);
    const ping = await request(server, "GET", "/ping");
    expect(ping.status).toBe(200);
    const late = await request(server, "POST", "/receipt", {
      token,
      body: { ...meta, ok: true, summary: emptySummary(), error: null, durationMs: 1 },
    });
    expect(late.status).toBe(409);
    expect(events.some((event) => (event as { kind: string }).kind === "done")).toBe(false);
    const lateProgress = await request(server, "POST", "/progress", {
      token,
      body: { ...meta, stage: "apply", done: 0, total: 1 },
    });
    expect(lateProgress.status).toBe(200);
    expect(server.isBusy()).toBe(false);
    const afterLost = await request(server, "GET", "/status", { token });
    expect(afterLost.body).toMatchObject({ phase: "idle", progress: null });
    const lateImages = await request(server, "GET", "/images?hashes=img-a", { token });
    expect(lateImages.status).toBe(409);
  });

  it("refuses a second phone while a sync runs and lets the first one finish", async () => {
    const OTHER: DeviceInfo = { id: "phone-2", name: "другой телефон", platform: "android" };
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const tokenA = await pair(server);
    const pairB = await request(server, "POST", "/pair", {
      body: { ...meta, code: server.code, device: OTHER },
    });
    const tokenB = String(pairB.body.token);
    await request(server, "POST", "/exchange", {
      token: tokenA,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    const conflict = await request(server, "POST", "/exchange", {
      token: tokenB,
      body: {
        ...meta,
        mode: "merge",
        inventory: EMPTY_INVENTORY,
        package: phonePackage({ device: OTHER }),
      },
    });
    expect(conflict.status).toBe(409);
    expect(String(conflict.body.error)).toContain("уже синхронизируется");
    const receipt = await request(server, "POST", "/receipt", {
      token: tokenA,
      body: { ...meta, ok: true, summary: emptySummary(), error: null, durationMs: 1000 },
    });
    expect(receipt.status).toBe(200);
  });

  it("refuses a receipt outside a sync and validates progress and receipt bodies", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const token = await pair(server);
    const noSync = await request(server, "POST", "/receipt", {
      token,
      body: { ...meta, ok: true, summary: emptySummary(), error: null, durationMs: 1 },
    });
    expect(noSync.status).toBe(409);
    const badStage = await request(server, "POST", "/progress", {
      token,
      body: { ...meta, stage: "nonsense", done: 0, total: 1 },
    });
    expect(badStage.status).toBe(400);
    const badNumbers = await request(server, "POST", "/progress", {
      token,
      body: { ...meta, stage: "exchange", done: -1, total: 1 },
    });
    expect(badNumbers.status).toBe(400);
    const badReceipt = await request(server, "POST", "/receipt", {
      token,
      body: { ...meta, ok: true, summary: { stubs: 1 }, error: null, durationMs: 1 },
    });
    expect(badReceipt.status).toBe(400);
  });

  it("newCode issues a fresh code, resets wrong attempts and keeps the receiver open", async () => {
    let clock = new Date("2026-12-21T12:00:00.000Z");
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => clock });
    expect(server.status()).toMatchObject({
      pairingOpen: true,
      blocked: false,
      expired: false,
      busy: false,
    });
    const wrong = String((Number(server.code) + 1) % 1_000_000).padStart(6, "0");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(server, "POST", "/pair", { body: { ...meta, code: wrong, device: PHONE } });
    }
    expect(server.status()).toMatchObject({ pairingOpen: false, blocked: true });

    const fresh = server.newCode();
    expect(fresh.code).toMatch(/^\d{6}$/);
    expect(server.status()).toMatchObject({ pairingOpen: true, blocked: false, expired: false });
    const paired = await request(server, "POST", "/pair", {
      body: { ...meta, code: fresh.code, device: PHONE },
    });
    expect(paired.status).toBe(200);

    clock = new Date(clock.getTime() + 5 * 60_000 + 1000);
    expect(server.status()).toMatchObject({ expired: true, pairingOpen: false });
  });

  it("fails the sync when the replace confirmation times out and clears the pending request", async () => {
    let clock = new Date(NOW);
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => clock, replaceTimeoutMs: 50 });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    const body = { ...meta, mode: "client-source", inventory: EMPTY_INVENTORY, package: phonePackage() };
    const pending = await request(server, "POST", "/exchange", { token, body });
    expect(pending.status).toBe(202);

    clock = new Date(clock.getTime() + 60);
    const expired = await request(server, "POST", "/exchange", { token, body });
    expect(expired.status).toBe(408);
    expect(events).toContainEqual({
      kind: "failed",
      deviceId: PHONE.id,
      message: "Телефон не дождался подтверждения замены",
    });
    const status = await request(server, "GET", "/status", { token });
    expect(status.body.phase).toBe("error");

    server.answerReplace(true);
    const again = await request(server, "POST", "/exchange", { token, body });
    expect(again.status).toBe(202);
    expect(server.isBusy()).toBe(true);
  });

  it("counts the phone's uploaded images on the phone → desktop side of the report", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const token = await pair(server);
    await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    const uploaded = await request(server, "POST", "/images", {
      token,
      body: { ...meta, images: [imageRow("img-1", "a")], total: 1 },
    });
    expect(uploaded.status).toBe(200);
    const receipt = await request(server, "POST", "/receipt", {
      token,
      body: { ...meta, ok: true, summary: emptySummary(), error: null, durationMs: 1000 },
    });
    expect((receipt.body.report as SyncReport).toDesktop).toMatchObject({ images: 1 });
  });

  it("announces that its own progress paused before waiting for the phone's receipt", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const events: unknown[] = [];
    server.onEvent((event) => events.push(event));
    const token = await pair(server);
    await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: EMPTY_INVENTORY, package: phonePackage() },
    });
    expect(events).toContainEqual({
      kind: "progress",
      deviceId: PHONE.id,
      progress: null,
    });
  });

  it("refuses an old protocol on progress, receipt and image upload", async () => {
    const { repos } = freshDesktop();
    const server = await startServer(repos, { now: () => NOW });
    const token = await pair(server);
    const old = { protocol: 2, schemaVersion: SCHEMA_VERSION };
    const progress = await request(server, "POST", "/progress", {
      token,
      body: { ...old, stage: "exchange", done: 0, total: 1 },
    });
    expect(progress.status).toBe(409);
    expect(String(progress.body.error)).toMatch(/Обновите приложение/);
    const receipt = await request(server, "POST", "/receipt", {
      token,
      body: { ...old, ok: true, summary: emptySummary(), error: null, durationMs: 1 },
    });
    expect(receipt.status).toBe(409);
    expect(String(receipt.body.error)).toMatch(/Обновите приложение/);
    const images = await request(server, "POST", "/images", {
      token,
      body: { ...old, images: [imageRow("img-1", "a")], total: 1 },
    });
    expect(images.status).toBe(409);
    expect(String(images.body.error)).toMatch(/Обновите приложение/);
  });
});
