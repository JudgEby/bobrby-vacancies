import http from "node:http";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

import { createDesktopDeviceSyncRepository } from "../adapters/desktop/device-sync";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import {
  DEVICE_SYNC_PROTOCOL,
  type DeviceInfo,
  type OwnerPackage,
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
  overrides: { now?: () => Date; replaceTimeoutMs?: number } = {},
): Promise<DeviceSyncServer> {
  const server = await startDeviceSyncServer({
    repositories: repos,
    device: PC,
    bind: "127.0.0.1",
    port: 0,
    now: overrides.now,
    replaceTimeoutMs: overrides.replaceTimeoutMs,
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
      (await request(server, "POST", "/inventory", { token, body: { ...meta, inventory: { vacancies: [], ownerUpdatedAt: null } } })).status,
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

    const inventory = { vacancies: [], ownerUpdatedAt: null };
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
    expect(reply.body.summary).toEqual({ stubs: 1, state: 1, hidden: 0, tags: 0, links: 0, dropped: 0 });
    const answer = reply.body.package as OwnerPackage;
    expect(answer.state.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);
    expect(answer.stubs.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);

    const own = await repos.deviceSync.buildOwnerPackage({ device: PC, onlyStubs: [], now });
    expect(own.state.map((row) => row.externalId).sort()).toEqual(["15_1001", "15_2002"]);

    const second = await request(server, "POST", "/exchange", { token, body: exchangeBody });
    expect(second.body.summary).toEqual({ stubs: 0, state: 0, hidden: 0, tags: 0, links: 0, dropped: 0 });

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
      body: { ...meta, schemaVersion: 99, mode: "merge", inventory: { vacancies: [], ownerUpdatedAt: null }, package: phonePackage() },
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
      body: { ...meta, mode: "merge", inventory: { vacancies: [], ownerUpdatedAt: null }, package: broken },
    });
    expect(reply.status).toBe(400);
    expect(String(reply.body.error)).toMatch(/state\.updatedAt/);

    const badEntity = phonePackage({
      tombstones: [{ entity: "nonsense", key: "x", deletedAt: "2026-12-21T10:00:00.000Z" } as never],
    });
    const second = await request(server, "POST", "/exchange", {
      token,
      body: { ...meta, mode: "merge", inventory: { vacancies: [], ownerUpdatedAt: null }, package: badEntity },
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
        inventory: { vacancies: [], ownerUpdatedAt: null },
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
      inventory: { vacancies: [], ownerUpdatedAt: null },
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
      inventory: { vacancies: [], ownerUpdatedAt: null },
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
