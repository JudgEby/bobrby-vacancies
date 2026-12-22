import {
  DEVICE_SYNC_PROTOCOL,
  IMAGE_BATCH_LIMIT,
  type ApplySummary,
  type ContactImageRow,
  type DeviceInfo,
  type OwnerPackage,
  type SyncInventory,
  type SyncProgress,
  type SyncReport,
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
  missingImageHashes,
  missingOcrKeys,
  missingVacancyIds,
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
  onProgress?: (progress: SyncProgress) => void;
}

function parseInventory(value: unknown): SyncInventory {
  const source = asObject(value);
  const vacancies = Array.isArray(source.vacancies)
    ? source.vacancies.map((entry) => {
        const row = asObject(entry);
        return {
          externalId: typeof row.externalId === "string" ? row.externalId : "",
          lastSeenAt: typeof row.lastSeenAt === "string" ? row.lastSeenAt : "",
          contentHash: typeof row.contentHash === "string" ? row.contentHash : "",
          removedAt: typeof row.removedAt === "string" ? row.removedAt : null,
        };
      })
    : [];
  const images = Array.isArray(source.images)
    ? source.images.filter((hash): hash is string => typeof hash === "string")
    : [];
  const ocr = Array.isArray(source.ocr)
    ? source.ocr.map((entry) => {
        const row = asObject(entry);
        return {
          imageHash: typeof row.imageHash === "string" ? row.imageHash : "",
          engine: typeof row.engine === "string" ? row.engine : "",
          valid: row.valid === true,
          attempts: typeof row.attempts === "number" ? row.attempts : 0,
        };
      })
    : [];
  return {
    vacancies,
    images,
    ocr,
    ownerUpdatedAt: typeof source.ownerUpdatedAt === "string" ? source.ownerUpdatedAt : null,
  };
}

function parseImages(value: unknown): ContactImageRow[] {
  const source = asObject(value);
  if (!Array.isArray(source.images)) return [];
  return source.images
    .map((entry) => {
      const row = asObject(entry);
      return {
        hash: typeof row.hash === "string" ? row.hash : "",
        bytesBase64: typeof row.bytesBase64 === "string" ? row.bytesBase64 : "",
      };
    })
    .filter((row) => row.hash !== "" && row.bytesBase64 !== "");
}

async function uploadImages(
  http: DeviceSyncHttp,
  base: string,
  token: string,
  images: ContactImageRow[],
  onProgress: (progress: SyncProgress) => void,
): Promise<void> {
  const total = images.length;
  let done = 0;
  for (let index = 0; index < images.length; index += IMAGE_BATCH_LIMIT) {
    const batch = images.slice(index, index + IMAGE_BATCH_LIMIT);
    const answer = await call(
      http,
      base,
      "POST",
      "/images",
      { images: batch, total },
      token,
      60_000,
    );
    const body = asObject(answer.data);
    if (answer.status !== 200) {
      throw new DeviceSyncRequestError(answer.status, errorMessage(answer.status, body));
    }
    done += batch.length;
    onProgress({ stage: "upload", done, total });
  }
}

async function downloadImages(
  http: DeviceSyncHttp,
  base: string,
  token: string,
  hashes: string[],
  onProgress: (progress: SyncProgress) => void,
): Promise<ContactImageRow[]> {
  const unique = [...new Set(hashes)];
  const total = unique.length;
  const images: ContactImageRow[] = [];
  let done = 0;
  for (let index = 0; index < unique.length; index += IMAGE_BATCH_LIMIT) {
    const batch = unique.slice(index, index + IMAGE_BATCH_LIMIT);
    const answer = await call(
      http,
      base,
      "GET",
      `/images?hashes=${encodeURIComponent(batch.join(","))}`,
      undefined,
      token,
      60_000,
    );
    const body = asObject(answer.data);
    if (answer.status !== 200) {
      throw new DeviceSyncRequestError(answer.status, errorMessage(answer.status, body));
    }
    for (const image of parseImages(body)) {
      if (batch.includes(image.hash)) images.push(image);
    }
    done += batch.length;
    onProgress({ stage: "download", done, total });
  }
  return images;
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
  const report = deps.onProgress ?? ((): void => {});

  report({ stage: "inventory", done: 0, total: 1 });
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
  report({ stage: "inventory", done: 1, total: 1 });
  const peerInventory = parseInventory(inventoryBody.inventory);
  const myInventory = await deps.repositories.deviceSync.readInventory();
  const full = mode === "client-source";
  const ownPackage: OwnerPackage = await deps.repositories.deviceSync.buildOwnerPackage({
    device,
    onlyStubs: full ? [] : missingIds(peerInventory, myInventory),
    vacancyIds: full ? [] : missingVacancyIds(peerInventory, myInventory),
    ocrKeys: full ? [] : missingOcrKeys(peerInventory, myInventory),
    full,
    now: now(),
  });

  const requestBody = {
    protocol: DEVICE_SYNC_PROTOCOL,
    schemaVersion,
    mode,
    inventory: myInventory,
    package: ownPackage,
  };

  report({ stage: "exchange", done: 0, total: 1 });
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
  report({ stage: "exchange", done: 1, total: 1 });
  const incoming = asObject(exchangeBody.package);
  if (!Array.isArray(incoming.stubs) || !Array.isArray(incoming.state)) {
    throw new DeviceSyncRequestError(exchange.status, "Компьютер прислал непонятные данные");
  }
  const incomingPackage: OwnerPackage = {
    ...(incoming as unknown as OwnerPackage),
    vacancies: Array.isArray(incoming.vacancies)
      ? (incoming.vacancies as OwnerPackage["vacancies"])
      : [],
    contacts: Array.isArray(incoming.contacts)
      ? (incoming.contacts as OwnerPackage["contacts"])
      : [],
    ocrCache: Array.isArray(incoming.ocrCache)
      ? (incoming.ocrCache as OwnerPackage["ocrCache"])
      : [],
  };

  // A replace of the phone wipes its images too, so it fetches every image of
  // the computer. When the computer is replaced it receives the phone's full
  // package and every phone image; a merge moves only the hashes one lacks.
  if (mode !== "server-source") {
    const ownImageHashes = full
      ? myInventory.images
      : missingImageHashes(peerInventory, myInventory);
    if (ownImageHashes.length > 0) {
      const ownImages = await deps.repositories.deviceSync.getImages(ownImageHashes);
      if (ownImages.length > 0) {
        await uploadImages(deps.http, base, token, ownImages, report);
      }
    }
  }

  report({ stage: "apply", done: 0, total: 1 });
  const applied = await deps.repositories.deviceSync.applyOwnerPackage(
    incomingPackage,
    now(),
    mode === "server-source" ? { replace: true } : undefined,
  );
  report({ stage: "apply", done: 1, total: 1 });

  // The inventory says which images the phone lacks, so a retry after a
  // dropped image batch still fetches the images the exchange already named.
  const toFetch =
    mode === "server-source"
      ? [...new Set(peerInventory.images)].sort()
      : missingImageHashes(myInventory, peerInventory);
  if (toFetch.length > 0) {
    const fetched = await downloadImages(deps.http, base, token, toFetch, report);
    const inserted =
      fetched.length > 0
        ? await deps.repositories.deviceSync.applyImages(fetched, now())
        : 0;
    applied.images += inserted;
  }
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
  let progress: SyncProgress | null = null;
  let result: SyncReport | null = null;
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
      progress,
      result,
      message,
      startedAt: null,
      peerActivity: null,
      serverPhase: null,
      lastReport: null,
      prefillAddress: null,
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
      progress = null;
      message = null;
      warning = null;
      try {
        const address = await currentAddress();
        const outcome = await syncWithComputer(
          { ...deps, onProgress: (next) => { progress = next; } },
          paired,
          { address, mode },
        );
        result = {
          completedAt: (deps.now ?? ((): Date => new Date()))().toISOString(),
          durationMs: 0,
          toPhone: outcome.applied,
          toDesktop: null,
          warning: outcome.warning,
          error: null,
          lost: false,
        };
        warning = outcome.warning;
      } catch (error) {
        // The failure stays in the state message; the screen shows it once
        // without a second copy from a thrown error.
        message = error instanceof Error ? error.message : String(error);
      } finally {
        syncing = false;
        waitingForConfirm = false;
        progress = null;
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
