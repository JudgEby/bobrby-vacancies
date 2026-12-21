import {
  DEVICE_SYNC_PROTOCOL,
  type ApplySummary,
  type DeviceInfo,
  type OwnerPackage,
  type SyncInventory,
} from "../../core/domain/device-sync";
import type { PairedDevice } from "../../core/ports/device-sync";
import type { Repositories } from "../../core/ports/repositories";
import type {
  DeviceSyncGuestBridge,
  DeviceSyncGuestState,
  DiscoveredComputer,
  SyncMode,
} from "../../lib/device-sync-types";
import {
  deviceSyncProtocolMismatch,
  missingIds,
  resolveDeviceInfo,
} from "../../core/use-cases/device-sync";
import { CAPACITOR_SCHEMA_VERSION } from "./migrations";

export const SYNC_PREFIX = "/device-sync/v1";
export const REPLACE_POLL_MS = 2000;
export const REPLACE_TIMEOUT_MS = 60_000;
export const CLOCK_SKEW_WARN_MS = 5 * 60_000;

/** The small JSON-over-HTTP surface the phone needs; production uses CapacitorHttp. */
export interface DeviceSyncHttpResponse {
  status: number;
  data: unknown;
}

export interface DeviceSyncHttp {
  request(options: {
    url: string;
    method: "GET" | "POST";
    headers?: Record<string, string>;
    data?: unknown;
    connectTimeout?: number;
    readTimeout?: number;
  }): Promise<DeviceSyncHttpResponse>;
}

export class DeviceSyncRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "DeviceSyncRequestError";
  }
}

export type {
  DeviceSyncGuestBridge,
  DeviceSyncGuestState,
  DiscoveredComputer,
  SyncMode,
} from "../../lib/device-sync-types";

export interface SyncOutcome {
  applied: ApplySummary;
  /** Whole minutes between the phone and the computer clocks, or null when close. */
  clockSkewMinutes: number | null;
  warning: string | null;
}

export interface DeviceSyncClientDeps {
  repositories: Repositories;
  http: DeviceSyncHttp;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  makeId?: () => string;
  schemaVersion?: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asObject(data: unknown): Record<string, unknown> {
  if (typeof data === "string") {
    try {
      const parsed: unknown = JSON.parse(data);
      return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
}

function errorMessage(status: number, body: Record<string, unknown>): string {
  if (typeof body.error === "string" && body.error !== "") return body.error;
  if (status === 401 || status === 403) return "Компьютер не принял устройство — подключите телефон заново.";
  if (status === 404) return "Компьютер не найден по этому адресу.";
  return `Компьютер ответил ошибкой (код ${status}).`;
}

/** `192.168.1.5:51823` or `http://192.168.1.5:51823` -> `http://192.168.1.5:51823`. */
export function normalizeAddress(address: string): string {
  const trimmed = address.trim().replace(/\/+$/, "");
  if (trimmed === "") throw new DeviceSyncRequestError(0, "Укажите адрес компьютера");
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new DeviceSyncRequestError(0, "Адрес компьютера указан неверно");
  }
  if (url.hostname === "") throw new DeviceSyncRequestError(0, "Адрес компьютера указан неверно");
  return `${url.protocol}//${url.host}`;
}

async function localDevice(deps: DeviceSyncClientDeps): Promise<DeviceInfo> {
  const now = deps.now ?? ((): Date => new Date());
  return resolveDeviceInfo(
    deps.repositories.settings,
    "android",
    "Телефон",
    deps.makeId ?? ((): string => globalThis.crypto.randomUUID()),
    now(),
  );
}

async function call(
  http: DeviceSyncHttp,
  base: string,
  method: "GET" | "POST",
  path: string,
  body: unknown,
  token: string | null,
  timeoutMs = 30_000,
): Promise<DeviceSyncHttpResponse> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token !== null) headers.authorization = `Bearer ${token}`;
  let response: DeviceSyncHttpResponse;
  try {
    response = await http.request({
      url: `${base}${SYNC_PREFIX}${path}`,
      method,
      headers,
      ...(body === undefined ? {} : { data: body }),
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new DeviceSyncRequestError(0, `Компьютер недоступен: ${reason}`);
  }
  return { status: response.status, data: response.data };
}

function checkMeta(body: Record<string, unknown>, schemaVersion: number): void {
  if (typeof body.protocol !== "number" && typeof body.schemaVersion !== "number") return;
  const mismatch = deviceSyncProtocolMismatch(
    {
      protocol: typeof body.protocol === "number" ? body.protocol : DEVICE_SYNC_PROTOCOL,
      schemaVersion: typeof body.schemaVersion === "number" ? body.schemaVersion : schemaVersion,
    },
    { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion },
  );
  if (mismatch !== null) throw new DeviceSyncRequestError(409, mismatch);
}

/**
 * Pairs this phone with the computer at `address`: sends the six-digit code
 * and stores the computer's id, name and the returned token in `sync_devices`.
 */
export async function pairWithComputer(
  deps: DeviceSyncClientDeps,
  address: string,
  code: string,
): Promise<PairedDevice> {
  const now = deps.now ?? ((): Date => new Date());
  const schemaVersion = deps.schemaVersion ?? CAPACITOR_SCHEMA_VERSION;
  const base = normalizeAddress(address);
  const device = await localDevice(deps);
  const answer = await call(deps.http, base, "POST", "/pair", {
    protocol: DEVICE_SYNC_PROTOCOL,
    schemaVersion,
    code: code.trim(),
    device,
  }, null);
  const body = asObject(answer.data);
  if (answer.status !== 200) throw new DeviceSyncRequestError(answer.status, errorMessage(answer.status, body));
  const token = body.token;
  const server = asObject(body.device);
  if (typeof token !== "string" || typeof server.id !== "string" || typeof server.name !== "string") {
    throw new DeviceSyncRequestError(answer.status, "Компьютер ответил непонятно — попробуйте ещё раз");
  }
  const paired: PairedDevice = {
    id: server.id,
    name: server.name,
    platform: "desktop",
    tokenHash: token,
    createdAt: now().toISOString(),
    lastSyncAt: null,
  };
  await deps.repositories.deviceSync.saveDevice(paired);
  return paired;
}

async function postExchange(
  http: DeviceSyncHttp,
  base: string,
  token: string,
  body: unknown,
): Promise<DeviceSyncHttpResponse> {
  return call(http, base, "POST", "/exchange", body, token);
}

/**
 * Runs one sync: inventory, exchange (merge, or replace in either direction),
 * applying the reply. In `client-source` mode the computer holds the answer
 * until its owner confirms, so the phone polls every two seconds for a minute.
 */
export async function syncWithComputer(
  deps: DeviceSyncClientDeps,
  peer: PairedDevice,
  options: { address: string; mode?: SyncMode },
): Promise<SyncOutcome> {
  const now = deps.now ?? ((): Date => new Date());
  const sleep = deps.sleep ?? defaultSleep;
  const schemaVersion = deps.schemaVersion ?? CAPACITOR_SCHEMA_VERSION;
  const mode = options.mode ?? "merge";
  if (peer.tokenHash === null) throw new DeviceSyncRequestError(0, "Телефон не подключён к компьютеру");
  const base = normalizeAddress(options.address);
  const token = peer.tokenHash;
  const device = await localDevice(deps);

  const inventoryReply = await call(
    deps.http,
    base,
    "POST",
    "/inventory",
    { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion, inventory: await deps.repositories.deviceSync.readInventory() },
    token,
  );
  const inventoryBody = asObject(inventoryReply.data);
  checkMeta(inventoryBody, schemaVersion);
  if (inventoryReply.status !== 200) {
    throw new DeviceSyncRequestError(inventoryReply.status, errorMessage(inventoryReply.status, inventoryBody));
  }
  const peerInventoryRaw = asObject(inventoryBody.inventory);
  const peerInventory: SyncInventory = {
    vacancies: Array.isArray(peerInventoryRaw.vacancies)
      ? (peerInventoryRaw.vacancies as { externalId: string; lastSeenAt: string }[])
      : [],
    ownerUpdatedAt: typeof peerInventoryRaw.ownerUpdatedAt === "string" ? peerInventoryRaw.ownerUpdatedAt : null,
  };
  const myInventory = await deps.repositories.deviceSync.readInventory();
  const ownPackage: OwnerPackage = await deps.repositories.deviceSync.buildOwnerPackage({
    device,
    onlyStubs: missingIds(peerInventory, myInventory),
    now: now(),
  });

  const requestBody = {
    protocol: DEVICE_SYNC_PROTOCOL,
    schemaVersion,
    mode,
    inventory: myInventory,
    package: ownPackage,
  };

  let exchange = await postExchange(deps.http, base, token, requestBody);
  if (mode === "client-source") {
    let waited = 0;
    while (exchange.status === 202) {
      if (waited + REPLACE_POLL_MS > REPLACE_TIMEOUT_MS) {
        throw new DeviceSyncRequestError(
          408,
          "Компьютер не подтвердил замену за минуту. Подойдите к компьютеру и нажмите «Подтвердить».",
        );
      }
      await sleep(REPLACE_POLL_MS);
      waited += REPLACE_POLL_MS;
      exchange = await postExchange(deps.http, base, token, requestBody);
    }
  }
  const exchangeBody = asObject(exchange.data);
  checkMeta(exchangeBody, schemaVersion);
  if (exchange.status !== 200) {
    throw new DeviceSyncRequestError(exchange.status, errorMessage(exchange.status, exchangeBody));
  }
  const incoming = asObject(exchangeBody.package);
  if (!Array.isArray(incoming.stubs) || !Array.isArray(incoming.state)) {
    throw new DeviceSyncRequestError(exchange.status, "Компьютер прислал непонятные данные");
  }
  const applied = await deps.repositories.deviceSync.applyOwnerPackage(
    incoming as unknown as OwnerPackage,
    now(),
    mode === "server-source" ? { replace: true } : undefined,
  );
  await deps.repositories.deviceSync.touchDevice(peer.id, now());

  let clockSkewMinutes: number | null = null;
  let warning: string | null = null;
  const serverTime = exchangeBody.serverTime;
  if (typeof serverTime === "string") {
    const delta = now().getTime() - Date.parse(serverTime);
    if (Number.isFinite(delta) && Math.abs(delta) > CLOCK_SKEW_WARN_MS) {
      clockSkewMinutes = Math.round(Math.abs(delta) / 60_000);
      const direction = delta > 0 ? "спешат" : "отстают";
      warning = `Часы на телефоне ${direction} на ${clockSkewMinutes} мин по сравнению с компьютером — порядок правок может нарушиться.`;
    }
  }
  return { applied, clockSkewMinutes, warning };
}

/**
 * The Android device-sync bridge the shared sync screen calls: holds the last
 * outcome and warning in memory between calls.
 */
export function createDeviceSyncGuestBridge(deps: {
  repositories: Repositories;
  http: DeviceSyncHttp;
  discover: () => Promise<DiscoveredComputer[]>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  makeId?: () => string;
}): DeviceSyncGuestBridge {
  let discovered: DiscoveredComputer[] = [];
  let searching = false;
  let syncing = false;
  let waitingForConfirm = false;
  let result: ApplySummary | null = null;
  let warning: string | null = null;
  let message: string | null = null;

  async function state(): Promise<DeviceSyncGuestState> {
    const devices = await deps.repositories.deviceSync.listDevices();
    const pair = devices.find((row) => row.platform === "desktop") ?? null;
    return {
      paired:
        pair === null
          ? null
          : {
              id: pair.id,
              name: pair.name,
              lastSyncAt: pair.lastSyncAt,
              firstSync: pair.lastSyncAt === null,
            },
      discovered,
      searching,
      syncing,
      waitingForConfirm,
      result,
      warning,
      message,
    };
  }

  async function currentAddress(): Promise<string> {
    const devices = await deps.repositories.deviceSync.listDevices();
    const pair = devices.find((row) => row.platform === "desktop");
    const saved = pair === undefined ? null : await deps.repositories.settings.get(`sync-address:${pair.id}`);
    if (saved === null || saved === "") throw new DeviceSyncRequestError(0, "Адрес компьютера потерян — подключите телефон заново");
    return saved;
  }

  return {
    state,

    async discover(): Promise<DeviceSyncGuestState> {
      searching = true;
      try {
        discovered = await deps.discover();
      } catch {
        discovered = [];
      } finally {
        searching = false;
      }
      // A paired phone's saved address may be stale after the PC changed IP:
      // a pong carrying the same device id refreshes it without re-pairing.
      const devices = await deps.repositories.deviceSync.listDevices();
      const paired = devices.find((row) => row.platform === "desktop");
      if (paired !== undefined) {
        const match = discovered.find((computer) => computer.id === paired.id) ?? null;
        if (match !== null) {
          const next = normalizeAddress(`${match.address}:${match.port}`);
          const saved = await deps.repositories.settings.get(`sync-address:${paired.id}`);
          if (saved !== next) {
            await deps.repositories.settings.set(
              `sync-address:${paired.id}`,
              next,
              (deps.now ?? ((): Date => new Date()))(),
            );
            message = "Адрес компьютера обновлён";
          }
        } else if (discovered.length === 0) {
          message = "Компьютер не найден в сети";
        }
      }
      return state();
    },

    async pair(address: string, code: string): Promise<DeviceSyncGuestState> {
      message = null;
      warning = null;
      result = null;
      const normalized = normalizeAddress(address);
      const paired = await pairWithComputer(deps, normalized, code);
      await deps.repositories.settings.set(
        `sync-address:${paired.id}`,
        normalized,
        (deps.now ?? ((): Date => new Date()))(),
      );
      return state();
    },

    async sync(mode: SyncMode = "merge"): Promise<DeviceSyncGuestState> {
      const devices = await deps.repositories.deviceSync.listDevices();
      const paired = devices.find((row) => row.platform === "desktop");
      if (paired === undefined) throw new DeviceSyncRequestError(0, "Телефон не подключён к компьютеру");
      syncing = true;
      waitingForConfirm = mode === "client-source";
      message = null;
      warning = null;
      try {
        const address = await currentAddress();
        const outcome = await syncWithComputer(deps, paired, { address, mode });
        result = outcome.applied;
        warning = outcome.warning;
      } catch (error) {
        // The failure stays in the state message; the screen shows it once
        // without a second copy from a thrown error.
        message = error instanceof Error ? error.message : String(error);
      } finally {
        syncing = false;
        waitingForConfirm = false;
      }
      return state();
    },

    async forget(): Promise<DeviceSyncGuestState> {
      const devices = await deps.repositories.deviceSync.listDevices();
      for (const device of devices) {
        await deps.repositories.deviceSync.removeDevice(device.id);
      }
      result = null;
      warning = null;
      message = null;
      return state();
    },
  };
}
