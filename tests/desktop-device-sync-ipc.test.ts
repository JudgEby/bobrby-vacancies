import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import { createDesktopBackend } from "../electron/app-backend";
import { createDeviceSyncController, pickLanAddress } from "../electron/device-sync-controller";
import { DEVICE_SYNC_PROTOCOL } from "../core/domain/device-sync";
import type {
  DesktopDeviceSyncController,
  DeviceSyncState,
} from "../lib/device-sync-types";
import { SCHEMA_VERSION } from "../lib/migrations";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-21T12:00:00.000Z");
const PHONE = { id: "phone-1", name: "realme", platform: "android" };

const dbs: TestDatabase[] = [];
const controllers: DesktopDeviceSyncController[] = [];

afterEach(async () => {
  while (controllers.length > 0) await controllers.pop()?.closeServer();
  while (dbs.length > 0) dbs.pop()?.close();
});

function idleState(overrides: Partial<DeviceSyncState> = {}): DeviceSyncState {
  return {
    open: false,
    code: null,
    expiresAt: null,
    url: null,
    phase: "idle",
    message: null,
    devices: [],
    result: null,
    lastSyncAt: null,
    pendingReplace: null,
    progress: null,
    startedAt: null,
    codeExpired: false,
    codeBlocked: false,
    peerActivity: null,
    lastReport: null,
    unseenReport: false,
    ...overrides,
  };
}

function fakeController() {
  const calls: string[] = [];
  let current = idleState();
  const controller: DesktopDeviceSyncController = {
    async state() {
      return current;
    },
    async open() {
      calls.push("open");
      current = idleState({ open: true, code: "123456", phase: "waiting", expiresAt: "2026-12-21T12:05:00.000Z" });
      return current;
    },
    async close() {
      calls.push("close");
      current = idleState();
      return current;
    },
    async forget(id) {
      calls.push(`forget:${id}`);
      current = { ...current, devices: current.devices.filter((device) => device.id !== id) };
      return current;
    },
    async answerReplace(accept) {
      calls.push(`answer:${String(accept)}`);
      current = idleState({ open: true, message: accept ? "Замена данных подтверждена" : "Замена данных отклонена" });
      return current;
    },
    async newCode() {
      calls.push("newCode");
      return current;
    },
    async acknowledge() {
      calls.push("acknowledge");
      return current;
    },
    async leave() {
      calls.push("leave");
      return current;
    },
    isSyncing() {
      return current.phase === "syncing";
    },
    async closeServer() {},
  };
  return { controller, calls, set: (next: DeviceSyncState) => (current = next) };
}

function openDesktop() {
  const test = createTestDatabase();
  dbs.push(test);
  const repos = createDesktopRepositories(test.db);
  const fake = fakeController();
  const backend = createDesktopBackend({
    db: test.db,
    repos,
    now: () => NOW,
    deviceSync: fake.controller,
  });
  return { test, repos, backend, fake };
}

describe("desktop IPC device-sync commands", () => {
  it("answers state, open and close through the bridge envelope", async () => {
    const { backend, fake } = openDesktop();
    expect(await backend.invoke("deviceSync.state", undefined)).toEqual({
      ok: true,
      value: idleState(),
    });

    const opened = await backend.invoke("deviceSync.open", undefined);
    expect(opened).toMatchObject({
      ok: true,
      value: { open: true, code: "123456", phase: "waiting" },
    });

    const closed = await backend.invoke("deviceSync.close", undefined);
    expect(closed).toMatchObject({ ok: true, value: { open: false, phase: "idle" } });
    expect(fake.calls).toEqual(["open", "close"]);
  });

  it("forgets a device and validates the payload", async () => {
    const { backend, fake } = openDesktop();
    fake.set(
      idleState({
        devices: [
          {
            id: "phone-1",
            name: "realme",
            platform: "android",
            createdAt: "2026-12-21T09:00:00.000Z",
            lastSyncAt: null,
          },
        ],
      }),
    );
    expect(await backend.invoke("deviceSync.forget", { id: 5 })).toMatchObject({
      ok: false,
      status: 400,
    });
    const reply = await backend.invoke("deviceSync.forget", { id: "phone-1" });
    expect(reply).toEqual({ ok: true, value: idleState() });
    expect(fake.calls).toContain("forget:phone-1");
  });

  it("passes the owner's replace answer and validates the payload", async () => {
    const { backend, fake } = openDesktop();
    fake.set(idleState({ open: true, pendingReplace: { deviceId: "phone-1", deviceName: "realme" } }));
    expect(await backend.invoke("deviceSync.answerReplace", { accept: "yes" })).toMatchObject({
      ok: false,
      status: 400,
    });
    const reply = await backend.invoke("deviceSync.answerReplace", { accept: true });
    expect(reply).toMatchObject({ ok: true, value: { message: "Замена данных подтверждена" } });
    expect(fake.calls).toEqual(["answer:true"]);
  });

  it("reports device sync unavailable when no controller is wired", async () => {
    const test = createTestDatabase();
    dbs.push(test);
    const backend = createDesktopBackend({
      db: test.db,
      repos: createDesktopRepositories(test.db),
      now: () => NOW,
    });
    expect(await backend.invoke("deviceSync.open", undefined)).toEqual({
      ok: false,
      status: 500,
      error: "device sync is not available",
    });
  });
});

function postJson(
  port: number,
  path: string,
  body: unknown,
  token?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: `/device-sync/v1${path}`,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? 0, body: raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>) });
        });
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

describe("pickLanAddress", () => {
  const entry = (address: string, internal = false) => [
    { address, netmask: "255.255.255.0", family: "IPv4", mac: "00", internal, cidr: `${address}/24` },
  ];

  it("prefers a real 192.168 adapter over a Hyper-V switch", () => {
    expect(
      pickLanAddress({
        "vEthernet (Default Switch)": entry("172.18.112.1") as never,
        Ethernet: entry("192.168.0.101") as never,
      }),
    ).toBe("192.168.0.101");
  });

  it("still returns an address when only a virtual adapter exists, and null with none", () => {
    expect(pickLanAddress({ Docker: entry("172.18.0.1") as never })).toBe("172.18.0.1");
    expect(pickLanAddress({})).toBeNull();
    expect(pickLanAddress({ Loopback: entry("127.0.0.1", true) as never })).toBeNull();
  });
});

describe("device-sync controller with a real receiver", () => {
  it("opens the receiver with a code, lists paired devices, forgets them and closes", async () => {
    const test = createTestDatabase();
    dbs.push(test);
    const repos = createDesktopRepositories(test.db);
    const controller = createDeviceSyncController({
      repositories: repos,
      now: () => NOW,
      discovery: false,
      bind: "127.0.0.1",
    });
    controllers.push(controller);

    expect(await controller.state()).toEqual(idleState());
    const opened = await controller.open();
    expect(opened.open).toBe(true);
    expect(opened.code).toMatch(/^\d{6}$/);
    expect(opened.phase).toBe("waiting");
    expect(opened.expiresAt).toBe("2026-12-21T12:05:00.000Z");
    const port = new URL(opened.url as string).port;

    const paired = await postJson(
      Number(port),
      "/pair",
      { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION, code: opened.code, device: PHONE },
    );
    expect(paired.status).toBe(200);
    const token = String(paired.body.token);

    // A second open returns the same waiting state without starting another server.
    const again = await controller.open();
    expect(again.code).toBe(opened.code);

    const withDevice = await controller.state();
    expect(withDevice.devices).toEqual([
      expect.objectContaining({ id: "phone-1", name: "realme", platform: "android" }),
    ]);

    const pending = await postJson(
      Number(port),
      "/exchange",
      {
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        mode: "client-source",
        inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
        package: {
          protocol: DEVICE_SYNC_PROTOCOL,
          device: PHONE,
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
        },
      },
      token,
    );
    expect(pending.status).toBe(202);
    expect((await controller.state()).pendingReplace).toEqual({
      deviceId: "phone-1",
      deviceName: "realme",
    });
    expect((await controller.state()).progress).toBeNull();

    const answered = await controller.answerReplace(false);
    expect(answered.pendingReplace).toBeNull();
    expect(answered.message).toBe("Замена данных отклонена");

    const forgotten = await controller.forget("phone-1");
    expect(forgotten.devices).toEqual([]);

    const closed = await controller.close();
    expect(closed.open).toBe(false);
    expect(closed.phase).toBe("idle");
  });

  it("keeps syncing until the receipt and ignores a late image upload after done", async () => {
    const test = createTestDatabase();
    dbs.push(test);
    const repos = createDesktopRepositories(test.db);
    const controller = createDeviceSyncController({
      repositories: repos,
      now: () => NOW,
      discovery: false,
      bind: "127.0.0.1",
    });
    controllers.push(controller);
    const opened = await controller.open();
    const port = Number(new URL(opened.url as string).port);
    const paired = await postJson(Number(port), "/pair", {
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      code: opened.code,
      device: PHONE,
    });
    const token = String(paired.body.token);

    const exchange = await postJson(
      port,
      "/exchange",
      {
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        mode: "merge",
        inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
        package: {
          protocol: DEVICE_SYNC_PROTOCOL,
          device: PHONE,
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
        },
      },
      token,
    );
    expect(exchange.status).toBe(200);
    const syncing = await controller.state();
    expect(syncing.phase).toBe("syncing");
    expect(syncing.result).toBeNull();
    expect(syncing.startedAt).not.toBeNull();

    const receipt = await postJson(
      port,
      "/receipt",
      {
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        ok: true,
        summary: {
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
        },
        error: null,
        durationMs: 3000,
      },
      token,
    );
    expect(receipt.status).toBe(200);
    const done = await controller.state();
    expect(done.phase).toBe("done");
    expect(done.result).not.toBeNull();
    expect(done.progress).toBeNull();

    const upload = await postJson(
      port,
      "/images",
      { images: [{ hash: "img-1", bytesBase64: Buffer.from("png").toString("base64") }], total: 1 },
      token,
    );
    expect(upload.status).toBe(409);
    const afterUpload = await controller.state();
    expect(afterUpload.phase).toBe("done");
    expect(afterUpload.progress).toBeNull();

    const pendingReplace = await postJson(
      port,
      "/exchange",
      {
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        mode: "client-source",
        inventory: { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null },
        package: {
          protocol: DEVICE_SYNC_PROTOCOL,
          device: PHONE,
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
        },
      },
      token,
    );
    expect(pendingReplace.status).toBe(202);
    const awaiting = await controller.state();
    expect(awaiting.pendingReplace).toEqual({ deviceId: "phone-1", deviceName: "realme" });
    expect(awaiting.result).toBeNull();
    expect(awaiting.message).toBeNull();
    expect(awaiting.phase).toBe("waiting");
  });
});

const EMPTY_SUMMARY = {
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

function emptyInventory() {
  return { vacancies: [], images: [], ocr: [], ownerUpdatedAt: null };
}

function emptyPhonePackage() {
  return {
    protocol: DEVICE_SYNC_PROTOCOL,
    device: PHONE,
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
  };
}

async function startMerge(port: number, token: string): Promise<void> {
  const reply = await postJson(
    port,
    "/exchange",
    {
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      mode: "merge",
      inventory: emptyInventory(),
      package: emptyPhonePackage(),
    },
    token,
  );
  expect(reply.status).toBe(200);
}

async function sendReceipt(port: number, token: string): Promise<Record<string, unknown>> {
  const reply = await postJson(
    port,
    "/receipt",
    {
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      ok: true,
      summary: { ...EMPTY_SUMMARY, state: 2, images: 4 },
      error: null,
      durationMs: 3000,
    },
    token,
  );
  expect(reply.status).toBe(200);
  return reply.body.report as Record<string, unknown>;
}

function liveController(
  options: { now?: () => Date; lostTimeoutMs?: number; replaceTimeoutMs?: number } = {},
) {
  const test = createTestDatabase();
  dbs.push(test);
  const repos = createDesktopRepositories(test.db);
  const controller = createDeviceSyncController({
    repositories: repos,
    now: options.now ?? (() => NOW),
    discovery: false,
    bind: "127.0.0.1",
    lostTimeoutMs: options.lostTimeoutMs,
    replaceTimeoutMs: options.replaceTimeoutMs,
  });
  controllers.push(controller);
  return { test, repos, controller };
}

async function openAndPair(controller: DesktopDeviceSyncController): Promise<{ port: number; token: string }> {
  const opened = await controller.open();
  const port = Number(new URL(opened.url as string).port);
  const paired = await postJson(Number(port), "/pair", {
    protocol: DEVICE_SYNC_PROTOCOL,
    schemaVersion: SCHEMA_VERSION,
    code: opened.code,
    device: PHONE,
  });
  expect(paired.status).toBe(200);
  return { port, token: String(paired.body.token) };
}

describe("device-sync controller: report, progress and lifetime", () => {
  it("tracks the running sync, saves the report and a fresh controller shows it", async () => {
    const { repos, controller } = liveController();
    const { port, token } = await openAndPair(controller);
    await startMerge(port, token);
    const syncing = await controller.state();
    expect(syncing.phase).toBe("syncing");
    expect(syncing.result).toBeNull();
    expect(syncing.progress).toBeNull();
    expect(syncing.startedAt).toBe(NOW.toISOString());

    const report = await sendReceipt(port, token);
    const done = await controller.state();
    expect(done.phase).toBe("done");
    expect(done.progress).toBeNull();
    expect(done.startedAt).toBeNull();
    expect(done.peerActivity).toBeNull();
    expect(done.result).toEqual(report);
    expect(done.lastReport).toEqual(report);
    expect(await repos.settings.get("last-sync-report")).toBe(JSON.stringify(report));

    const second = createDeviceSyncController({
      repositories: repos,
      now: () => NOW,
      discovery: false,
      bind: "127.0.0.1",
    });
    controllers.push(second);
    expect((await second.state()).lastReport).toEqual(report);
  });

  it("shows the phone's reported stage as peer activity and clears it on done", async () => {
    const { controller } = liveController();
    const { port, token } = await openAndPair(controller);
    await startMerge(port, token);
    await postJson(
      port,
      "/progress",
      {
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        stage: "apply",
        done: 0,
        total: 1,
      },
      token,
    );
    const active = await controller.state();
    expect(active.peerActivity).toEqual({ stage: "apply", done: 0, total: 1 });
    await sendReceipt(port, token);
    expect((await controller.state()).peerActivity).toBeNull();

    await postJson(
      port,
      "/progress",
      {
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        stage: "download",
        done: 0,
        total: 1,
      },
      token,
    );
    expect((await controller.state()).peerActivity).toBeNull();
    await startMerge(port, token);
    expect((await controller.state()).peerActivity).toBeNull();
  });

  it("keeps a running sync after leave and closes the receiver once the receipt arrives", async () => {
    const { controller } = liveController();
    const { port, token } = await openAndPair(controller);
    await startMerge(port, token);
    const left = await controller.leave();
    expect(left.open).toBe(true);
    expect(left.phase).toBe("syncing");

    const report = await sendReceipt(port, token);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const after = await controller.state();
    expect(after.open).toBe(false);
    expect(after.unseenReport).toBe(true);
    expect(after.result).toEqual(report);
    expect(after.lastReport).toEqual(report);

    const acknowledged = await controller.acknowledge();
    expect(acknowledged.unseenReport).toBe(false);
  });

  it("leave while idle closes the receiver like close", async () => {
    const { controller } = liveController();
    await controller.open();
    const left = await controller.leave();
    expect(left.open).toBe(false);
    expect(left.phase).toBe("idle");
  });

  it("newCode issues a fresh code, and expiry and five wrong codes are reported", async () => {
    let clock = new Date(NOW);
    const { controller } = liveController({ now: () => clock });
    const opened = await controller.open();
    expect(opened.codeExpired).toBe(false);
    expect(opened.codeBlocked).toBe(false);
    const port = Number(new URL(opened.url as string).port);

    clock = new Date(clock.getTime() + 5 * 60_000 + 1000);
    expect((await controller.state()).codeExpired).toBe(true);

    const renewed = await controller.newCode();
    expect(renewed.code).toMatch(/^\d{6}$/);
    expect(renewed.codeExpired).toBe(false);
    expect(renewed.open).toBe(true);

    const wrong = String((Number(renewed.code) + 1) % 1_000_000).padStart(6, "0");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await postJson(port, "/pair", {
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        code: wrong,
        device: PHONE,
      });
    }
    expect((await controller.state()).codeBlocked).toBe(true);
    const again = await controller.newCode();
    expect(again.codeBlocked).toBe(false);
  });

  it("reports the lost phone after the timeout and clears the progress", async () => {
    const { controller } = liveController({ lostTimeoutMs: 60 });
    const { port, token } = await openAndPair(controller);
    await startMerge(port, token);
    expect((await controller.state()).phase).toBe("syncing");
    await new Promise((resolve) => setTimeout(resolve, 250));
    const lost = await controller.state();
    expect(lost.open).toBe(true);
    expect(lost.phase).toBe("waiting");
    expect(lost.progress).toBeNull();
    expect(lost.peerActivity).toBeNull();
    expect(lost.message).toBe("Связь с телефоном потеряна — телефон больше не отвечает");
  });

  it("closes the receiver when a pending replace times out after the owner left the screen", async () => {
    let clock = new Date(NOW);
    const { controller } = liveController({ now: () => clock, replaceTimeoutMs: 50 });
    const { port, token } = await openAndPair(controller);
    const body = {
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      mode: "client-source",
      inventory: emptyInventory(),
      package: emptyPhonePackage(),
    };
    const pending = await postJson(port, "/exchange", body, token);
    expect(pending.status).toBe(202);
    const waiting = await controller.state();
    expect(waiting.pendingReplace).toEqual({ deviceId: "phone-1", deviceName: "realme" });

    const left = await controller.leave();
    expect(left.open).toBe(true);

    clock = new Date(clock.getTime() + 60);
    const expired = await postJson(port, "/exchange", body, token);
    expect(expired.status).toBe(408);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const after = await controller.state();
    expect(after.open).toBe(false);
    expect(after.pendingReplace).toBeNull();
    expect(after.unseenReport).toBe(false);
    expect(after.message).toBe("Телефон не дождался подтверждения замены");
  });
});
