import {
  DEVICE_SYNC_PROTOCOL,
  IMAGE_BATCH_LIMIT,
  emptySummary,
  type ApplySummary,
  type ContactImageRow,
  type DeviceInfo,
  type OwnerPackage,
  type SyncInventory,
  type SyncPhase,
  type SyncProgress,
  type SyncReport,
  type SyncStage,
} from "../../core/domain/device-sync";
import type { PairedDevice } from "../../core/ports/device-sync";
import type { Repositories } from "../../core/ports/repositories";
import {
  LAST_SYNC_REPORT_KEY,
  type DeviceSyncGuestBridge,
  type DeviceSyncGuestState,
  type DeviceSyncMessageTone,
  type DiscoveredComputer,
  type SyncMode,
  type SyncPeerActivity,
} from "../../lib/device-sync-types";
import { parseSyncReport } from "../../lib/device-sync-view";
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
/** How often the phone asks the computer what it is doing during a long call. */
export const STATUS_POLL_MS = 700;
/** How often the phone pings the computer while a long local step runs, keeping the lost timer alive. */
export const KEEPALIVE_MS = 10_000;
const RECEIPT_RETRY_MS = 500;
const UNREACHABLE_MESSAGE =
  "Компьютер не отвечает — проверьте, что на нём открыт экран «Синхронизация» и оба устройства в одной сети Wi-Fi.";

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
  /** The final two-way report: the computer's answer or, failing that, the phone's own. */
  report: SyncReport;
}

export interface DeviceSyncClientDeps {
  repositories: Repositories;
  http: DeviceSyncHttp;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  makeId?: () => string;
  schemaVersion?: number;
  onProgress?: (progress: SyncProgress) => void;
  /** What the computer reports doing while the phone waits for it. */
  onPeerActivity?: (activity: SyncPeerActivity | null) => void;
  /** True once the computer holds a replace request for its owner's answer. */
  onWaitingConfirm?: (waiting: boolean) => void;
  statusPollMs?: number;
  heartbeatMs?: number;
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

const SUMMARY_KEYS = [
  "stubs",
  "vacancies",
  "contacts",
  "images",
  "ocr",
  "state",
  "hidden",
  "tags",
  "links",
  "dropped",
] as const;

function parseSummary(value: unknown): ApplySummary | null {
  if (typeof value !== "object" || value === null) return null;
  const source = value as Record<string, unknown>;
  const result = {} as Record<(typeof SUMMARY_KEYS)[number], number>;
  for (const key of SUMMARY_KEYS) {
    if (typeof source[key] !== "number") return null;
    result[key] = source[key] as number;
  }
  return result as unknown as ApplySummary;
}

const STAGES = new Set<SyncStage>(["inventory", "exchange", "upload", "apply", "download"]);

function parseProgress(value: unknown): SyncProgress | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.stage !== "string" || !STAGES.has(row.stage as SyncStage)) return null;
  if (typeof row.done !== "number" || typeof row.total !== "number") return null;
  return { stage: row.stage as SyncStage, done: row.done, total: row.total };
}

type NotifyProgress = (progress: SyncProgress) => Promise<void>;

async function uploadImages(
  http: DeviceSyncHttp,
  base: string,
  token: string,
  images: ContactImageRow[],
  notify: NotifyProgress,
  schemaVersion: number,
): Promise<void> {
  const total = images.length;
  let done = 0;
  await notify({ stage: "upload", done, total });
  for (let index = 0; index < images.length; index += IMAGE_BATCH_LIMIT) {
    const batch = images.slice(index, index + IMAGE_BATCH_LIMIT);
    const answer = await call(
      http,
      base,
      "POST",
      "/images",
      { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion, images: batch, total },
      token,
      60_000,
    );
    const body = asObject(answer.data);
    if (answer.status !== 200) {
      throw new DeviceSyncRequestError(answer.status, errorMessage(answer.status, body));
    }
    done += batch.length;
    await notify({ stage: "upload", done, total });
  }
}

async function downloadImages(
  http: DeviceSyncHttp,
  base: string,
  token: string,
  hashes: string[],
  notify: NotifyProgress,
): Promise<ContactImageRow[]> {
  const unique = [...new Set(hashes)];
  const total = unique.length;
  const images: ContactImageRow[] = [];
  let done = 0;
  await notify({ stage: "download", done, total });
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
    await notify({ stage: "download", done, total });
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
  if (status === 409 && typeof body.error === "string" && body.error.includes("Синхронизация не идёт")) {
    return "Связь с компьютером прервалась — нажмите «Синхронизировать» ещё раз";
  }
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
  } catch {
    throw new DeviceSyncRequestError(0, UNREACHABLE_MESSAGE);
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
 * Asks `GET /status` every `pollMs` while the phone waits for the computer and
 * forwards the computer's phase and own progress. A missed poll is ignored.
 */
function startStatusPolling(
  http: DeviceSyncHttp,
  base: string,
  token: string,
  pollMs: number,
  onActivity: (activity: SyncPeerActivity) => void,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  const poll = async (): Promise<void> => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const answer = await call(http, base, "GET", "/status", undefined, token, 5000);
      const body = asObject(answer.data);
      if (!stopped && answer.status === 200 && typeof body.phase === "string") {
        onActivity({ phase: body.phase as SyncPhase, progress: parseProgress(body.progress) });
      }
    } catch {
      // The next poll asks again.
    } finally {
      inFlight = false;
    }
  };
  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      void poll().finally(schedule);
    }, pollMs);
    (timer as { unref?: () => void }).unref?.();
  };
  schedule();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
  };
}

/**
 * Pings `GET /status` every `ms` while a sync runs. It changes nothing on
 * screen; it keeps the computer's lost-phone timer alive during long local
 * steps on the phone (building the package, applying a full replace).
 */
function startKeepAlive(
  http: DeviceSyncHttp,
  base: string,
  token: string,
  ms: number,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      void call(http, base, "GET", "/status", undefined, token, 5000)
        .catch(() => {})
        .finally(schedule);
    }, ms);
    (timer as { unref?: () => void }).unref?.();
  };
  schedule();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
  };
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
 * the phone's stage reports and status polls while it waits, applying the
 * reply, image batches both ways and a closing receipt to the computer. In
 * `client-source` mode the computer holds the answer until its owner confirms,
 * so the phone polls every two seconds for a minute.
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
  const reportPeer = deps.onPeerActivity ?? ((): void => {});
  const pollMs = deps.statusPollMs ?? STATUS_POLL_MS;
  const heartbeatMs = deps.heartbeatMs ?? KEEPALIVE_MS;
  const startedAtMs = now().getTime();
  const elapsed = (): number => Math.max(0, now().getTime() - startedAtMs);
  let stopPolling: (() => void) | null = null;
  let stopKeepAlive: (() => void) | null = null;
  let exchanged = false;
  const meta = { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion };
  const notify: NotifyProgress = async (next) => {
    report(next);
    await call(deps.http, base, "POST", "/progress", { ...meta, ...next }, token, 5000).catch(() => {});
  };

  try {
    stopKeepAlive = startKeepAlive(deps.http, base, token, heartbeatMs);
    await notify({ stage: "inventory", done: 0, total: 1 });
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
    await notify({ stage: "inventory", done: 1, total: 1 });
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

    await notify({ stage: "exchange", done: 0, total: 1 });
    stopPolling = startStatusPolling(deps.http, base, token, pollMs, (activity) => {
      reportPeer(activity);
    });
    let exchange = await postExchange(deps.http, base, token, requestBody);
    if (mode === "client-source") {
      let waited = 0;
      let waiting = false;
      while (exchange.status === 202) {
        if (!waiting) {
          waiting = true;
          deps.onWaitingConfirm?.(true);
        }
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
      if (waiting) deps.onWaitingConfirm?.(false);
    }
    stopPolling();
    stopPolling = null;
    reportPeer(null);
    const exchangeBody = asObject(exchange.data);
    checkMeta(exchangeBody, schemaVersion);
    if (exchange.status !== 200) {
      throw new DeviceSyncRequestError(exchange.status, errorMessage(exchange.status, exchangeBody));
    }
    exchanged = true;
    await notify({ stage: "exchange", done: 1, total: 1 });
    const toDesktop = parseSummary(exchangeBody.summary);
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
          await uploadImages(deps.http, base, token, ownImages, notify, schemaVersion);
        }
      }
    }

    await notify({ stage: "apply", done: 0, total: 1 });
    const applied = await deps.repositories.deviceSync.applyOwnerPackage(
      incomingPackage,
      now(),
      mode === "server-source" ? { replace: true } : undefined,
    );
    await notify({ stage: "apply", done: 1, total: 1 });

    // The inventory says which images the phone lacks, so a retry after a
    // dropped image batch still fetches the images the exchange already named.
    const toFetch =
      mode === "server-source"
        ? [...new Set(peerInventory.images)].sort()
        : missingImageHashes(myInventory, peerInventory);
    if (toFetch.length > 0) {
      const fetched = await downloadImages(deps.http, base, token, toFetch, notify);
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

    const fallbackReport: SyncReport = {
      completedAt: now().toISOString(),
      durationMs: elapsed(),
      toPhone: applied,
      toDesktop,
      warning,
      error: null,
      lost: false,
    };
    // The receipt tells the computer the phone has finished. It is retried
    // once after a transport failure and never turns a finished sync into an
    // error: the phone keeps its own report in that case.
    const receiptBody = {
      ...meta,
      ok: true,
      summary: applied,
      error: null,
      durationMs: fallbackReport.durationMs,
    };
    let finalReport = fallbackReport;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const answer = await call(deps.http, base, "POST", "/receipt", receiptBody, token, 30_000);
        if (answer.status === 200) {
          const body = asObject(answer.data);
          const parsed =
            body.report === null || body.report === undefined
              ? null
              : parseSyncReport(JSON.stringify(body.report));
          if (parsed !== null && parsed.error === null) finalReport = parsed;
        }
        break;
      } catch (receiptError) {
        const unreachable =
          receiptError instanceof DeviceSyncRequestError && receiptError.status === 0;
        if (attempt === 0 && unreachable) {
          await sleep(RECEIPT_RETRY_MS);
          continue;
        }
        break;
      }
    }
    if (stopKeepAlive !== null) stopKeepAlive();
    return { applied, clockSkewMinutes, warning, report: finalReport };
  } catch (error) {
    if (stopPolling !== null) stopPolling();
    if (stopKeepAlive !== null) stopKeepAlive();
    reportPeer(null);
    deps.onWaitingConfirm?.(false);
    if (exchanged) {
      const message = error instanceof Error ? error.message : String(error);
      await call(
        deps.http,
        base,
        "POST",
        "/receipt",
        { ...meta, ok: false, summary: emptySummary(), error: message, durationMs: elapsed() },
        token,
        5000,
      ).catch(() => {});
    }
    throw error;
  }
}

function isPairingLost(error: unknown): boolean {
  if (!(error instanceof DeviceSyncRequestError)) return false;
  if (error.status === 401) return true;
  if (error.status !== 403) return false;
  return /не спарено|не принял устройство/i.test(error.message);
}

function isUnreachable(error: unknown): boolean {
  return error instanceof DeviceSyncRequestError && error.status === 0 && error.message === UNREACHABLE_MESSAGE;
}

/**
 * The Android device-sync bridge the shared sync screen calls: keeps the
 * running sync's progress, the computer's activity, the last report (also in
 * settings) and the pairing state between calls.
 */
export function createDeviceSyncGuestBridge(deps: {
  repositories: Repositories;
  http: DeviceSyncHttp;
  discover: () => Promise<DiscoveredComputer[]>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  makeId?: () => string;
  statusPollMs?: number;
}): DeviceSyncGuestBridge {
  const now = deps.now ?? ((): Date => new Date());
  let discovered: DiscoveredComputer[] = [];
  let searching = false;
  let syncing = false;
  let waitingForConfirm = false;
  let progress: SyncProgress | null = null;
  let result: SyncReport | null = null;
  let lastReport: SyncReport | null = null;
  let lastReportLoaded = false;
  let message: string | null = null;
  let messageTone: DeviceSyncMessageTone | null = null;
  let startedAt: string | null = null;
  let peerActivity: SyncProgress | null = null;
  let serverPhase: SyncPhase | null = null;
  let prefillAddress: string | null = null;
  let syncingPair: PairedDevice | null = null;

  async function state(): Promise<DeviceSyncGuestState> {
    if (!lastReportLoaded && !(syncing && syncingPair !== null)) {
      lastReportLoaded = true;
      try {
        lastReport = parseSyncReport(await deps.repositories.settings.get(LAST_SYNC_REPORT_KEY));
      } catch {
        lastReport = null;
      }
    }
    // While a sync runs its own repository work holds the phone's single
    // database queue: the screen must still get the live progress from memory
    // instead of waiting behind the apply and freezing at an old stage.
    let pair: PairedDevice | null;
    if (syncing && syncingPair !== null) {
      pair = syncingPair;
    } else {
      const devices = await deps.repositories.deviceSync.listDevices();
      pair = devices.find((row) => row.platform === "desktop") ?? null;
    }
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
      messageTone,
      startedAt,
      peerActivity,
      serverPhase,
      lastReport,
      prefillAddress,
    };
  }

  async function currentAddress(): Promise<string> {
    const devices = await deps.repositories.deviceSync.listDevices();
    const pair = devices.find((row) => row.platform === "desktop");
    const saved = pair === undefined ? null : await deps.repositories.settings.get(`sync-address:${pair.id}`);
    if (saved === null || saved === "") throw new DeviceSyncRequestError(0, "Адрес компьютера потерян — подключите телефон заново");
    return saved;
  }

  async function findComputerAgain(deviceId: string): Promise<DiscoveredComputer | null> {
    try {
      const found = await deps.discover();
      return found.find((computer) => computer.id === deviceId) ?? null;
    } catch {
      return null;
    }
  }

  async function handlePairingLost(deviceId: string): Promise<void> {
    const saved = await deps.repositories.settings.get(`sync-address:${deviceId}`);
    prefillAddress = saved === null || saved === "" ? null : saved;
    const devices = await deps.repositories.deviceSync.listDevices();
    for (const device of devices) {
      await deps.repositories.deviceSync.removeDevice(device.id);
    }
    discovered = [];
    result = null;
    message = "Компьютер больше не узнаёт этот телефон — введите новый код с компьютера";
    messageTone = "error";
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
              now(),
            );
            message = "Адрес компьютера обновлён";
            messageTone = "info";
          }
        } else if (discovered.length === 0) {
          message = "Компьютер не найден в сети";
          messageTone = "warning";
        }
      }
      return state();
    },

    async pair(address: string, code: string): Promise<DeviceSyncGuestState> {
      message = null;
      messageTone = null;
      result = null;
      prefillAddress = null;
      const normalized = normalizeAddress(address);
      const paired = await pairWithComputer(deps, normalized, code);
      await deps.repositories.settings.set(
        `sync-address:${paired.id}`,
        normalized,
        now(),
      );
      discovered = [];
      return state();
    },

    async sync(mode: SyncMode = "merge"): Promise<DeviceSyncGuestState> {
      const devices = await deps.repositories.deviceSync.listDevices();
      const paired = devices.find((row) => row.platform === "desktop");
      if (paired === undefined) throw new DeviceSyncRequestError(0, "Телефон не подключён к компьютеру");
      syncingPair = paired;
      syncing = true;
      waitingForConfirm = false;
      progress = null;
      message = null;
      messageTone = null;
      result = null;
      startedAt = now().toISOString();
      peerActivity = null;
      serverPhase = null;
      const runSync = (address: string): Promise<SyncOutcome> =>
        syncWithComputer(
          {
            ...deps,
            onProgress: (next) => {
              progress = next;
            },
            onPeerActivity: (activity) => {
              peerActivity = activity?.progress ?? null;
              serverPhase = activity?.phase ?? null;
            },
            onWaitingConfirm: (waiting) => {
              waitingForConfirm = waiting;
            },
          },
          paired,
          { address, mode },
        );
      try {
        const address = await currentAddress();
        let outcome: SyncOutcome | null = null;
        let pairingLost = false;
        try {
          outcome = await runSync(address);
        } catch (error) {
          if (isPairingLost(error)) {
            pairingLost = true;
          } else if (isUnreachable(error)) {
            const found = await findComputerAgain(paired.id);
            const next = found === null ? null : normalizeAddress(`${found.address}:${found.port}`);
            if (next === null || next === address) throw error;
            await deps.repositories.settings.set(`sync-address:${paired.id}`, next, now());
            try {
              outcome = await runSync(next);
            } catch (retryError) {
              if (isPairingLost(retryError)) pairingLost = true;
              else throw retryError;
            }
          } else {
            throw error;
          }
        }
        if (pairingLost) {
          await handlePairingLost(paired.id);
        } else if (outcome !== null) {
          result = outcome.report;
          lastReport = outcome.report;
          try {
            await deps.repositories.settings.set(
              LAST_SYNC_REPORT_KEY,
              JSON.stringify(outcome.report),
              now(),
            );
          } catch {
            // The report is still shown from memory this run.
          }
        }
      } catch (error) {
        // The failure stays in the state message; the screen shows it once
        // without a second copy from a thrown error.
        message = error instanceof Error ? error.message : String(error);
        messageTone = "error";
      } finally {
        syncing = false;
        syncingPair = null;
        waitingForConfirm = false;
        progress = null;
        startedAt = null;
        peerActivity = null;
        serverPhase = null;
      }
      return state();
    },

    async forget(): Promise<DeviceSyncGuestState> {
      const devices = await deps.repositories.deviceSync.listDevices();
      for (const device of devices) {
        await deps.repositories.deviceSync.removeDevice(device.id);
      }
      result = null;
      lastReport = null;
      message = null;
      messageTone = null;
      prefillAddress = null;
      discovered = [];
      try {
        await deps.repositories.settings.set(LAST_SYNC_REPORT_KEY, "", now());
      } catch {
        // Forgetting must not fail because the old report could not be cleared.
      }
      return state();
    },
  };
}
