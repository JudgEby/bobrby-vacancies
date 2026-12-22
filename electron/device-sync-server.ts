import { createHash, randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { gunzipSync, gzipSync } from "node:zlib";

import {
  DEVICE_SYNC_PROTOCOL,
  IMAGE_BATCH_LIMIT,
  emptySummary,
  type ApplySummary,
  type ContactImageRow,
  type ContactRow,
  type DeviceInfo,
  type OcrCacheRow,
  type OwnerPackage,
  type SyncInventory,
  type SyncPhase,
  type SyncProgress,
  type SyncReport,
  type SyncStage,
  type VacancyRow,
} from "../core/domain/device-sync";
import type { ContactKind } from "../core/domain/ocr-validate";
import type { PairedDevice } from "../core/ports/device-sync";
import type { Repositories } from "../core/ports/repositories";
import {
  deviceSyncProtocolMismatch,
  missingIds,
  missingImageHashes,
  missingOcrKeys,
  missingVacancyIds,
} from "../core/use-cases/device-sync";
import { SCHEMA_VERSION } from "../lib/migrations";

const PREFIX = "/device-sync/v1";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const STAGES = new Set<SyncStage>(["inventory", "exchange", "upload", "apply", "download"]);

export type DeviceSyncServerEvent =
  | { kind: "paired"; device: PairedDevice }
  | { kind: "pending-replace"; deviceId: string; deviceName: string }
  | { kind: "progress"; deviceId: string; progress: SyncProgress | null }
  | { kind: "peer-progress"; deviceId: string; progress: SyncProgress }
  | { kind: "done"; deviceId: string; report: SyncReport }
  | { kind: "failed"; deviceId: string; message: string }
  | { kind: "lost"; deviceId: string };

export interface DeviceSyncServerOptions {
  repositories: Repositories;
  device: DeviceInfo;
  bind?: string;
  port?: number;
  now?: () => Date;
  codeTtlMs?: number;
  replaceTimeoutMs?: number;
  maxAttempts?: number;
  /** A sync with no authenticated request for this long is reported lost. */
  lostTimeoutMs?: number;
}

export interface DeviceSyncServerStatus {
  code: string;
  expiresAt: string;
  pairingOpen: boolean;
  blocked: boolean;
  expired: boolean;
  busy: boolean;
}

export interface DeviceSyncServer {
  port: number;
  code: string;
  expiresAt: string;
  url: string;
  close(): Promise<void>;
  onEvent(listener: (event: DeviceSyncServerEvent) => void): () => void;
  answerReplace(accept: boolean): void;
  status(): DeviceSyncServerStatus;
  newCode(): { code: string; expiresAt: string };
  isBusy(): boolean;
}

interface PendingReplace {
  state: "pending" | "accepted" | "declined";
  package: OwnerPackage;
  inventory: SyncInventory;
  requestedAt: number;
}

/** One running sync owned by one phone: what the desktop applied and still has to send. */
interface ActiveSync {
  deviceId: string;
  startedAt: number;
  ownSummary: ApplySummary;
  uploadDone: number;
  outTotal: number;
  outDone: number;
  pendingOutImages: Set<string>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HttpError(400, "Некорректный запрос");
  }
  return value as Record<string, unknown>;
}

function readInventory(value: unknown): SyncInventory {
  const source = asRecord(value);
  const vacancies = source.vacancies;
  if (!Array.isArray(vacancies)) throw new HttpError(400, "Некорректный список вакансий");
  const list = vacancies.map((entry) => {
    const row = asRecord(entry);
    if (
      typeof row.externalId !== "string" ||
      typeof row.lastSeenAt !== "string" ||
      typeof row.contentHash !== "string" ||
      (row.removedAt !== null && typeof row.removedAt !== "string")
    ) {
      throw new HttpError(400, "Некорректный список вакансий");
    }
    return {
      externalId: row.externalId,
      lastSeenAt: row.lastSeenAt,
      contentHash: row.contentHash,
      removedAt: row.removedAt,
    };
  });
  const imagesRaw = source.images ?? [];
  if (!Array.isArray(imagesRaw) || imagesRaw.some((hash) => typeof hash !== "string")) {
    throw new HttpError(400, "Некорректный список картинок");
  }
  const ocrRaw = source.ocr ?? [];
  if (!Array.isArray(ocrRaw)) throw new HttpError(400, "Некорректный список OCR");
  const ocr = ocrRaw.map((entry) => {
    const row = asRecord(entry);
    if (
      typeof row.imageHash !== "string" ||
      typeof row.engine !== "string" ||
      typeof row.valid !== "boolean" ||
      typeof row.attempts !== "number"
    ) {
      throw new HttpError(400, "Некорректный список OCR");
    }
    return {
      imageHash: row.imageHash,
      engine: row.engine,
      valid: row.valid,
      attempts: row.attempts,
    };
  });
  const ownerUpdatedAt = source.ownerUpdatedAt;
  if (ownerUpdatedAt !== null && typeof ownerUpdatedAt !== "string") {
    throw new HttpError(400, "Некорректное поле ownerUpdatedAt");
  }
  return {
    vacancies: list,
    images: imagesRaw as string[],
    ocr,
    ownerUpdatedAt: ownerUpdatedAt as string | null,
  };
}

const VACANCY_STATUSES = new Set(["none", "favorite", "responded", "hidden"]);
const CONTACT_KINDS = new Set(["phone", "email"]);
const TOMBSTONE_ENTITIES = new Set([
  "employer",
  "tag",
  "vacancy-tag",
  "tag-alias",
  "tag-alias-break",
]);

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") throw new HttpError(400, `Некорректное поле ${field}`);
  return value;
}

function nullableString(value: unknown, field: string): string | null {
  if (value === null) return null;
  return requiredString(value, field);
}

function recordArray(value: unknown, field: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new HttpError(400, `Некорректное поле ${field}`);
  return value.map((entry) => asRecord(entry));
}

function readPackage(value: unknown): OwnerPackage {
  const source = asRecord(value);
  const device = asRecord(source.device);
  if (typeof device.id !== "string" || typeof device.name !== "string") {
    throw new HttpError(400, "Некорректные данные устройства");
  }
  const stubs = recordArray(source.stubs, "stubs").map((row) => ({
    externalId: requiredString(row.externalId, "stubs.externalId"),
    url: requiredString(row.url, "stubs.url"),
    title: requiredString(row.title, "stubs.title"),
    company: nullableString(row.company, "stubs.company"),
    unp: nullableString(row.unp, "stubs.unp"),
    salaryRaw: nullableString(row.salaryRaw, "stubs.salaryRaw"),
    city: nullableString(row.city, "stubs.city"),
    publishedRaw: requiredString(row.publishedRaw, "stubs.publishedRaw"),
    publishedAt: requiredString(row.publishedAt, "stubs.publishedAt"),
    firstSeenAt: requiredString(row.firstSeenAt, "stubs.firstSeenAt"),
    lastSeenAt: requiredString(row.lastSeenAt, "stubs.lastSeenAt"),
  }));
  const vacancies = recordArray(source.vacancies ?? [], "vacancies").map((row): VacancyRow => ({
    externalId: requiredString(row.externalId, "vacancies.externalId"),
    url: requiredString(row.url, "vacancies.url"),
    title: requiredString(row.title, "vacancies.title"),
    descriptionHtml: requiredString(row.descriptionHtml, "vacancies.descriptionHtml"),
    descriptionText: requiredString(row.descriptionText, "vacancies.descriptionText"),
    salaryRaw: nullableString(row.salaryRaw, "vacancies.salaryRaw"),
    contactName: nullableString(row.contactName, "vacancies.contactName"),
    company: nullableString(row.company, "vacancies.company"),
    companyUrl: nullableString(row.companyUrl, "vacancies.companyUrl"),
    unp: nullableString(row.unp, "vacancies.unp"),
    city: nullableString(row.city, "vacancies.city"),
    publishedRaw: requiredString(row.publishedRaw, "vacancies.publishedRaw"),
    publishedAt: requiredString(row.publishedAt, "vacancies.publishedAt"),
    isVip: row.isVip === true,
    firstSeenAt: requiredString(row.firstSeenAt, "vacancies.firstSeenAt"),
    lastSeenAt: requiredString(row.lastSeenAt, "vacancies.lastSeenAt"),
    removedAt: nullableString(row.removedAt, "vacancies.removedAt"),
    contentHash: requiredString(row.contentHash, "vacancies.contentHash"),
  }));
  const contacts = recordArray(source.contacts ?? [], "contacts").map((row): ContactRow => {
    const kind = requiredString(row.kind, "contacts.kind");
    if (!CONTACT_KINDS.has(kind)) throw new HttpError(400, "Некорректное поле contacts.kind");
    if (typeof row.position !== "number") throw new HttpError(400, "Некорректное поле contacts.position");
    return {
      externalId: requiredString(row.externalId, "contacts.externalId"),
      kind: kind as ContactKind,
      position: row.position,
      operator: nullableString(row.operator, "contacts.operator"),
      imageHash: requiredString(row.imageHash, "contacts.imageHash"),
      value: nullableString(row.value, "contacts.value"),
      valueRaw: nullableString(row.valueRaw, "contacts.valueRaw"),
      valid: row.valid === true,
    };
  });
  const ocrCache = recordArray(source.ocrCache ?? [], "ocrCache").map((row): OcrCacheRow => {
    const kind = requiredString(row.kind, "ocrCache.kind");
    if (!CONTACT_KINDS.has(kind)) throw new HttpError(400, "Некорректное поле ocrCache.kind");
    if (typeof row.attempts !== "number") throw new HttpError(400, "Некорректное поле ocrCache.attempts");
    return {
      imageHash: requiredString(row.imageHash, "ocrCache.imageHash"),
      engine: requiredString(row.engine, "ocrCache.engine"),
      kind: kind as ContactKind,
      text: requiredString(row.text, "ocrCache.text"),
      valid: row.valid === true,
      attempts: row.attempts,
      createdAt: requiredString(row.createdAt, "ocrCache.createdAt"),
    };
  });
  const state = recordArray(source.state, "state").map((row) => {
    const status = requiredString(row.status, "state.status");
    if (!VACANCY_STATUSES.has(status)) throw new HttpError(400, "Некорректное поле state.status");
    return {
      externalId: requiredString(row.externalId, "state.externalId"),
      status: status as OwnerPackage["state"][number]["status"],
      note: nullableString(row.note, "state.note"),
      updatedAt: requiredString(row.updatedAt, "state.updatedAt"),
    };
  });
  const hidden = recordArray(source.hidden, "hidden").map((row) => ({
    unp: requiredString(row.unp, "hidden.unp"),
    company: nullableString(row.company, "hidden.company"),
    createdAt: requiredString(row.createdAt, "hidden.createdAt"),
  }));
  const tags = recordArray(source.tags, "tags").map((row) => ({
    name: requiredString(row.name, "tags.name"),
    nameKey: requiredString(row.nameKey, "tags.nameKey"),
    color: requiredString(row.color, "tags.color"),
    createdAt: requiredString(row.createdAt, "tags.createdAt"),
    updatedAt: requiredString(row.updatedAt, "tags.updatedAt"),
  }));
  const links = recordArray(source.links, "links").map((row) => ({
    externalId: requiredString(row.externalId, "links.externalId"),
    tagNameKey: requiredString(row.tagNameKey, "links.tagNameKey"),
    createdAt: requiredString(row.createdAt, "links.createdAt"),
  }));
  const tombstones = recordArray(source.tombstones, "tombstones").map((row) => {
    const entity = requiredString(row.entity, "tombstones.entity");
    if (!TOMBSTONE_ENTITIES.has(entity)) {
      throw new HttpError(400, "Некорректное поле tombstones.entity");
    }
    return {
      entity: entity as OwnerPackage["tombstones"][number]["entity"],
      key: requiredString(row.key, "tombstones.key"),
      deletedAt: requiredString(row.deletedAt, "tombstones.deletedAt"),
    };
  });
  return {
    protocol: Number(source.protocol),
    device: {
      id: device.id,
      name: device.name,
      platform: device.platform === "desktop" ? "desktop" : "android",
    },
    generatedAt: typeof source.generatedAt === "string" ? source.generatedAt : "",
    stubs,
    vacancies,
    contacts,
    ocrCache,
    state,
    hidden,
    tags,
    links,
    tombstones,
  };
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

function readSummary(value: unknown): ApplySummary {
  const source = asRecord(value);
  const result = {} as Record<(typeof SUMMARY_KEYS)[number], number>;
  for (const key of SUMMARY_KEYS) {
    const count = source[key];
    if (typeof count !== "number" || !Number.isFinite(count) || count < 0) {
      throw new HttpError(400, `Некорректное поле summary.${key}`);
    }
    result[key] = count;
  }
  return result as unknown as ApplySummary;
}

function readProgress(value: unknown): SyncProgress {
  const source = asRecord(value);
  if (typeof source.stage !== "string" || !STAGES.has(source.stage as SyncStage)) {
    throw new HttpError(400, "Некорректный этап синхронизации");
  }
  const done = source.done;
  const total = source.total;
  if (
    typeof done !== "number" ||
    typeof total !== "number" ||
    !Number.isFinite(done) ||
    !Number.isFinite(total) ||
    done < 0 ||
    total < 0
  ) {
    throw new HttpError(400, "Некорректный счётчик этапа синхронизации");
  }
  return { stage: source.stage as SyncStage, done, total };
}

/**
 * The desktop side of device sync while the sync window is open: a small HTTP
 * server on the home network that pairs a phone with a six-digit code, runs
 * one sync session at a time (phases, the desktop's own progress, the phone's
 * reported stage, the lost-phone timer) and closes with the window; nothing
 * listens outside it.
 */
export async function startDeviceSyncServer(
  options: DeviceSyncServerOptions,
): Promise<DeviceSyncServer> {
  const { repositories, device } = options;
  const now = options.now ?? ((): Date => new Date());
  const bind = options.bind ?? "0.0.0.0";
  const requestedPort = options.port ?? 0;
  const codeTtlMs = options.codeTtlMs ?? 5 * 60_000;
  const replaceTimeoutMs = options.replaceTimeoutMs ?? 60_000;
  const maxAttempts = options.maxAttempts ?? 5;
  const lostTimeoutMs = options.lostTimeoutMs ?? 30_000;
  let code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  let expiresAt = new Date(now().getTime() + codeTtlMs).toISOString();
  let failedAttempts = 0;
  let closed = false;
  let phase: SyncPhase = "idle";
  let progress: SyncProgress | null = null;
  let peerProgress: SyncProgress | null = null;
  let active: ActiveSync | null = null;
  let lostTimer: NodeJS.Timeout | null = null;
  const pendingReplaces = new Map<string, PendingReplace>();
  const listeners = new Set<(event: DeviceSyncServerEvent) => void>();

  function emit(event: DeviceSyncServerEvent): void {
    for (const listener of listeners) listener(event);
  }

  function pairingOpen(): boolean {
    return !closed && now().getTime() < Date.parse(expiresAt) && failedAttempts < maxAttempts;
  }

  function requirePairing(): void {
    if (closed) throw new HttpError(403, "Приём телефона закрыт — откройте «Принимать телефон» на компьютере");
    if (failedAttempts >= maxAttempts) {
      throw new HttpError(403, "Слишком много неверных попыток — нажмите «Новый код» на компьютере");
    }
    if (now().getTime() >= Date.parse(expiresAt)) {
      throw new HttpError(403, "Код истёк — нажмите «Новый код» на компьютере");
    }
  }

  function clearLostTimer(): void {
    if (lostTimer !== null) clearTimeout(lostTimer);
    lostTimer = null;
  }

  function armLostTimer(): void {
    clearLostTimer();
    if (active === null) return;
    const ownerId = active.deviceId;
    lostTimer = setTimeout(() => {
      lostTimer = null;
      if (active === null || active.deviceId !== ownerId) return;
      const deviceId = active.deviceId;
      pendingReplaces.delete(deviceId);
      resetSync("idle");
      emit({ kind: "lost", deviceId });
    }, lostTimeoutMs);
    lostTimer.unref?.();
  }

  function touch(deviceId: string): void {
    if (active !== null && active.deviceId === deviceId) armLostTimer();
  }

  function setProgress(deviceId: string, next: SyncProgress | null): void {
    progress = next;
    emit({ kind: "progress", deviceId, progress: next });
  }

  function resetSync(nextPhase: SyncPhase): void {
    clearLostTimer();
    active = null;
    phase = nextPhase;
    progress = null;
    peerProgress = null;
  }

  /** Starts a new session for `deviceId`; refuses while another phone owns a running one. */
  function beginSync(deviceId: string, time: Date): ActiveSync {
    if (active !== null && active.deviceId !== deviceId) {
      throw new HttpError(409, "Подождите: компьютер уже синхронизируется с другим телефоном");
    }
    active = {
      deviceId,
      startedAt: time.getTime(),
      ownSummary: emptySummary(),
      uploadDone: 0,
      outTotal: 0,
      outDone: 0,
      pendingOutImages: new Set(),
    };
    progress = null;
    armLostTimer();
    return active;
  }

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buffer.length;
      if (total > MAX_BODY_BYTES) throw new HttpError(413, "Слишком большой запрос");
      chunks.push(buffer);
    }
    let payload = Buffer.concat(chunks);
    if (req.headers["content-encoding"] === "gzip") {
      payload = gunzipSync(payload);
    }
    if (payload.length === 0) return {};
    try {
      return asRecord(JSON.parse(payload.toString("utf8")));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, "Некорректный JSON");
    }
  }

  function sendJson(
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    body: unknown,
  ): void {
    let payload = Buffer.from(JSON.stringify(body), "utf8");
    const headers: Record<string, string | number> = { "content-type": "application/json; charset=utf-8" };
    if (String(req.headers["accept-encoding"] ?? "").includes("gzip")) {
      payload = gzipSync(payload);
      headers["content-encoding"] = "gzip";
    }
    headers["content-length"] = payload.length;
    res.writeHead(status, headers);
    res.end(payload);
  }

  function checkMeta(body: Record<string, unknown>): void {
    const mismatch = deviceSyncProtocolMismatch(
      { protocol: Number(body.protocol), schemaVersion: Number(body.schemaVersion) },
      { protocol: DEVICE_SYNC_PROTOCOL, schemaVersion: SCHEMA_VERSION },
    );
    if (mismatch !== null) throw new HttpError(409, mismatch);
  }

  async function authenticate(req: IncomingMessage): Promise<PairedDevice> {
    const header = String(req.headers.authorization ?? "");
    if (!header.startsWith("Bearer ")) throw new HttpError(401, "Нужен токен устройства");
    const token = header.slice("Bearer ".length).trim();
    if (token === "") throw new HttpError(401, "Нужен токен устройства");
    const hash = sha256Hex(token);
    const deviceRow = (await repositories.deviceSync.listDevices()).find(
      (row) => row.tokenHash === hash,
    );
    if (deviceRow === undefined) throw new HttpError(403, "Устройство не спарено");
    return deviceRow;
  }

  async function handlePair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    checkMeta(body);
    requirePairing();
    const given = typeof body.code === "string" ? body.code.trim() : "";
    if (given !== code) {
      failedAttempts += 1;
      throw new HttpError(403, "Код неверен — проверьте код на компьютере");
    }
    const peer = asRecord(body.device);
    if (typeof peer.id !== "string" || typeof peer.name !== "string") {
      throw new HttpError(400, "Некорректные данные устройства");
    }
    const token = randomBytes(32).toString("hex");
    const paired: PairedDevice = {
      id: peer.id,
      name: peer.name,
      platform: peer.platform === "desktop" ? "desktop" : "android",
      tokenHash: sha256Hex(token),
      createdAt: now().toISOString(),
      lastSyncAt: null,
    };
    await repositories.deviceSync.saveDevice(paired);
    emit({ kind: "paired", device: paired });
    sendJson(req, res, 200, { token, device, serverTime: now().toISOString() });
  }

  async function handleInventory(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const row = await authenticate(req);
    touch(row.id);
    const body = await readJson(req);
    checkMeta(body);
    readInventory(body.inventory);
    const inventory = await repositories.deviceSync.readInventory();
    sendJson(req, res, 200, {
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      inventory,
      serverTime: now().toISOString(),
    });
  }

  async function buildReply(
    inventory: SyncInventory,
    time: Date,
    full = false,
  ): Promise<{ reply: OwnerPackage; serverInventory: SyncInventory }> {
    const serverInventory = await repositories.deviceSync.readInventory();
    const reply = await repositories.deviceSync.buildOwnerPackage({
      device,
      onlyStubs: full ? [] : missingIds(inventory, serverInventory),
      vacancyIds: full ? [] : missingVacancyIds(inventory, serverInventory),
      ocrKeys: full ? [] : missingOcrKeys(inventory, serverInventory),
      full,
      now: time,
    });
    return { reply, serverInventory };
  }

  function planOutgoingImages(session: ActiveSync, phoneInventory: SyncInventory, serverInventory: SyncInventory): void {
    session.pendingOutImages = new Set(missingImageHashes(phoneInventory, serverInventory));
    session.outTotal = session.pendingOutImages.size;
    session.outDone = 0;
  }

  async function handleStatus(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const row = await authenticate(req);
    touch(row.id);
    sendJson(req, res, 200, {
      protocol: DEVICE_SYNC_PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      serverTime: now().toISOString(),
      phase,
      progress,
      peerProgress,
    });
  }

  async function handleProgress(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const row = await authenticate(req);
    const body = await readJson(req);
    checkMeta(body);
    const reported = readProgress(body);
    if (active === null && (phase === "done" || phase === "error")) {
      // A late report from a sync that already finished or failed must not
      // leave its stage behind as the phone's activity for the next sync.
      sendJson(req, res, 200, { status: "ok" });
      return;
    }
    if (active !== null && active.deviceId !== row.id) {
      throw new HttpError(409, "Подождите: компьютер уже синхронизируется с другим телефоном");
    }
    // A progress line reports on an existing session; it never starts one, so
    // a late report after «Готово» or a lost phone cannot revive the progress.
    if (active !== null) armLostTimer();
    peerProgress = reported;
    emit({ kind: "peer-progress", deviceId: row.id, progress: reported });
    sendJson(req, res, 200, { status: "ok" });
  }

  async function handleReceipt(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const row = await authenticate(req);
    const body = await readJson(req);
    checkMeta(body);
    if (typeof body.ok !== "boolean") throw new HttpError(400, "Некорректное поле ok");
    const summary = readSummary(body.summary);
    const error = body.error === null || body.error === undefined ? null : requiredString(body.error, "error");
    const durationMs = body.durationMs;
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
      throw new HttpError(400, "Некорректное поле durationMs");
    }
    if (active === null || active.deviceId !== row.id) {
      throw new HttpError(409, "Синхронизация не идёт");
    }
    const session = active;
    const time = now();
    if (!body.ok) {
      const message = error ?? "Синхронизация не удалась";
      pendingReplaces.delete(row.id);
      resetSync("error");
      emit({ kind: "failed", deviceId: row.id, message });
      sendJson(req, res, 200, { status: "ok", report: null });
      return;
    }
    const report: SyncReport = {
      completedAt: time.toISOString(),
      durationMs: Math.round(durationMs),
      toPhone: summary,
      toDesktop: session.ownSummary,
      warning: null,
      error: null,
      lost: false,
    };
    pendingReplaces.delete(row.id);
    resetSync("done");
    emit({ kind: "done", deviceId: row.id, report });
    sendJson(req, res, 200, { status: "ok", report });
  }

  async function handleImagesUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const deviceRow = await authenticate(req);
    const body = await readJson(req);
    checkMeta(body);
    const raw = body.images;
    if (!Array.isArray(raw)) throw new HttpError(400, "Некорректный список картинок");
    if (raw.length > IMAGE_BATCH_LIMIT) {
      throw new HttpError(413, "Слишком много картинок за один запрос");
    }
    const images = raw.map((entry): ContactImageRow => {
      const row = asRecord(entry);
      return {
        hash: requiredString(row.hash, "images.hash"),
        bytesBase64: requiredString(row.bytesBase64, "images.bytesBase64"),
      };
    });
    if (active === null || active.deviceId !== deviceRow.id) {
      throw new HttpError(409, "Синхронизация не идёт");
    }
    const session = active;
    const stored = await repositories.deviceSync.applyImages(images, now());
    // Uploaded images belong to the phone → desktop side of the report.
    session.ownSummary = { ...session.ownSummary, images: session.ownSummary.images + stored };
    session.uploadDone += images.length;
    const total =
      typeof body.total === "number" && body.total > 0 ? Math.max(body.total, session.uploadDone) : session.uploadDone;
    phase = "images-in";
    armLostTimer();
    setProgress(deviceRow.id, { stage: "upload", done: session.uploadDone, total });
    sendJson(req, res, 200, { status: "ok", stored });
  }

  async function handleImagesDownload(req: IncomingMessage, res: ServerResponse, query: string): Promise<void> {
    const deviceRow = await authenticate(req);
    const raw = new URLSearchParams(query).get("hashes") ?? "";
    const hashes = raw
      .split(",")
      .map((hash) => hash.trim())
      .filter((hash) => hash !== "");
    if (hashes.length === 0) throw new HttpError(400, "Не указаны картинки");
    if (hashes.length > IMAGE_BATCH_LIMIT) {
      throw new HttpError(413, "Слишком много картинок за один запрос");
    }
    if (active === null || active.deviceId !== deviceRow.id) {
      throw new HttpError(409, "Синхронизация не идёт");
    }
    const session = active;
    const images = await repositories.deviceSync.getImages(hashes);
    for (const hash of hashes) {
      if (session.pendingOutImages.delete(hash)) session.outDone += 1;
    }
    phase = "images-out";
    armLostTimer();
    setProgress(deviceRow.id, { stage: "download", done: session.outDone, total: session.outTotal });
    sendJson(req, res, 200, { images });
  }

  async function handleExchange(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const deviceRow = await authenticate(req);
    const body = await readJson(req);
    checkMeta(body);
    const mode = body.mode ?? "merge";
    if (mode !== "merge" && mode !== "server-source" && mode !== "client-source") {
      throw new HttpError(400, "Неизвестный режим обмена");
    }
    const inventory = readInventory(body.inventory);
    const incoming = readPackage(body.package);
    const time = now();
    const pending = pendingReplaces.get(deviceRow.id);

    if (mode === "merge") {
      const session = beginSync(deviceRow.id, time);
      phase = "receiving";
      setProgress(deviceRow.id, { stage: "exchange", done: 0, total: 1 });
      const summary = await repositories.deviceSync.applyOwnerPackage(incoming, time);
      session.ownSummary = summary;
      phase = "building";
      const { reply, serverInventory } = await buildReply(inventory, time);
      setProgress(deviceRow.id, { stage: "exchange", done: 1, total: 1 });
      setProgress(deviceRow.id, null);
      planOutgoingImages(session, inventory, serverInventory);
      await repositories.deviceSync.touchDevice(deviceRow.id, time);
      phase = "waiting-phone";
      armLostTimer();
      sendJson(req, res, 200, { status: "ok", package: reply, summary, serverTime: time.toISOString() });
      return;
    }

    if (mode === "server-source") {
      const session = beginSync(deviceRow.id, time);
      phase = "building";
      setProgress(deviceRow.id, { stage: "exchange", done: 0, total: 1 });
      const { reply, serverInventory } = await buildReply(inventory, time, true);
      // The phone replaces its base, so it fetches every image the desktop has.
      session.pendingOutImages = new Set(serverInventory.images);
      session.outTotal = session.pendingOutImages.size;
      session.outDone = 0;
      setProgress(deviceRow.id, { stage: "exchange", done: 1, total: 1 });
      setProgress(deviceRow.id, null);
      await repositories.deviceSync.touchDevice(deviceRow.id, time);
      phase = "waiting-phone";
      armLostTimer();
      const summary = emptySummary();
      sendJson(req, res, 200, { status: "ok", package: reply, summary, serverTime: time.toISOString() });
      return;
    }

    if (pending === undefined) {
      beginSync(deviceRow.id, time);
      pendingReplaces.set(deviceRow.id, {
        state: "pending",
        package: incoming,
        inventory,
        requestedAt: time.getTime(),
      });
      phase = "awaiting-confirm";
      armLostTimer();
      emit({ kind: "pending-replace", deviceId: deviceRow.id, deviceName: deviceRow.name });
      sendJson(req, res, 202, { status: "awaiting-confirmation" });
      return;
    }
    if (pending.state === "pending") {
      if (time.getTime() - pending.requestedAt > replaceTimeoutMs) {
        pendingReplaces.delete(deviceRow.id);
        resetSync("error");
        emit({
          kind: "failed",
          deviceId: deviceRow.id,
          message: "Телефон не дождался подтверждения замены",
        });
        throw new HttpError(408, "Время подтверждения истекло");
      }
      armLostTimer();
      sendJson(req, res, 202, { status: "awaiting-confirmation" });
      return;
    }
    if (pending.state === "declined") {
      pendingReplaces.delete(deviceRow.id);
      resetSync("idle");
      throw new HttpError(403, "Замена данных на компьютере отклонена");
    }
    pendingReplaces.delete(deviceRow.id);
    const session =
      active !== null && active.deviceId === deviceRow.id ? active : beginSync(deviceRow.id, time);
    phase = "receiving";
    setProgress(deviceRow.id, { stage: "exchange", done: 0, total: 1 });
    const summary = await repositories.deviceSync.applyOwnerPackage(pending.package, time, {
      replace: true,
    });
    session.ownSummary = summary;
    phase = "building";
    const { reply, serverInventory } = await buildReply(pending.inventory, time);
    setProgress(deviceRow.id, { stage: "exchange", done: 1, total: 1 });
    setProgress(deviceRow.id, null);
    planOutgoingImages(session, pending.inventory, serverInventory);
    await repositories.deviceSync.touchDevice(deviceRow.id, time);
    phase = "waiting-phone";
    armLostTimer();
    sendJson(req, res, 200, { status: "ok", package: reply, summary, serverTime: time.toISOString() });
  }

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const rawUrl = req.url ?? "";
    const [url, query = ""] = rawUrl.split("?");
    if (!(url ?? "").startsWith(PREFIX)) throw new HttpError(404, "Не найдено");
    const route = (url ?? "").slice(PREFIX.length);
    const method = req.method ?? "GET";
    if (method === "GET" && route === "/ping") {
      sendJson(req, res, 200, {
        app: "bobrby-vacancies",
        protocol: DEVICE_SYNC_PROTOCOL,
        schemaVersion: SCHEMA_VERSION,
        device,
        pairingOpen: pairingOpen(),
        serverTime: now().toISOString(),
      });
      return;
    }
    if (method === "POST" && route === "/pair") {
      await handlePair(req, res);
      return;
    }
    if (method === "POST" && route === "/inventory") {
      await handleInventory(req, res);
      return;
    }
    if (method === "GET" && route === "/status") {
      await handleStatus(req, res);
      return;
    }
    if (method === "POST" && route === "/progress") {
      await handleProgress(req, res);
      return;
    }
    if (method === "POST" && route === "/receipt") {
      await handleReceipt(req, res);
      return;
    }
    if (method === "POST" && route === "/exchange") {
      await handleExchange(req, res);
      return;
    }
    if (method === "GET" && route === "/images") {
      await handleImagesDownload(req, res, query);
      return;
    }
    if (method === "POST" && route === "/images") {
      await handleImagesUpload(req, res);
      return;
    }
    throw new HttpError(404, "Не найдено");
  }

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        sendJson(req, res, error.status, { error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      sendJson(req, res, 500, { error: message });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, bind, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : requestedPort;

  return {
    port,
    get code(): string {
      return code;
    },
    get expiresAt(): string {
      return expiresAt;
    },
    url: `http://${bind === "0.0.0.0" || bind === "::" ? "127.0.0.1" : bind}:${port}`,
    async close(): Promise<void> {
      closed = true;
      clearLostTimer();
      pendingReplaces.clear();
      // Stop accepting calls and drop idle keep-alive sockets; a response that
      // is being written right now (the receipt answer) finishes first.
      server.closeIdleConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections?.();
    },
    onEvent(listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    answerReplace(accept: boolean): void {
      for (const pending of pendingReplaces.values()) {
        if (pending.state === "pending") pending.state = accept ? "accepted" : "declined";
      }
    },
    status(): DeviceSyncServerStatus {
      return {
        code,
        expiresAt,
        pairingOpen: pairingOpen(),
        blocked: failedAttempts >= maxAttempts,
        expired: now().getTime() >= Date.parse(expiresAt),
        busy: active !== null,
      };
    },
    newCode(): { code: string; expiresAt: string } {
      code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      expiresAt = new Date(now().getTime() + codeTtlMs).toISOString();
      failedAttempts = 0;
      return { code, expiresAt };
    },
    isBusy(): boolean {
      return active !== null;
    },
  };
}
