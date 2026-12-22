import { createHash, randomBytes, randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { gunzipSync, gzipSync } from "node:zlib";

import {
  DEVICE_SYNC_PROTOCOL,
  IMAGE_BATCH_LIMIT,
  type ApplySummary,
  type ContactImageRow,
  type ContactRow,
  type DeviceInfo,
  type OcrCacheRow,
  type OwnerPackage,
  type SyncInventory,
  type SyncProgress,
  type VacancyRow,
} from "../core/domain/device-sync";
import type { ContactKind } from "../core/domain/ocr-validate";
import type { PairedDevice } from "../core/ports/device-sync";
import type { Repositories } from "../core/ports/repositories";
import {
  deviceSyncProtocolMismatch,
  missingIds,
  missingOcrKeys,
  missingVacancyIds,
} from "../core/use-cases/device-sync";
import { SCHEMA_VERSION } from "../lib/migrations";

const PREFIX = "/device-sync/v1";
const MAX_BODY_BYTES = 8 * 1024 * 1024;

export type DeviceSyncServerEvent =
  | { kind: "paired"; device: PairedDevice }
  | { kind: "pending-replace"; deviceId: string; deviceName: string }
  | { kind: "progress"; deviceId: string; progress: SyncProgress }
  | { kind: "done"; deviceId: string; summary: ApplySummary };

export interface DeviceSyncServerOptions {
  repositories: Repositories;
  device: DeviceInfo;
  bind?: string;
  port?: number;
  now?: () => Date;
  codeTtlMs?: number;
  replaceTimeoutMs?: number;
  maxAttempts?: number;
}

export interface DeviceSyncServer {
  port: number;
  code: string;
  expiresAt: string;
  url: string;
  close(): Promise<void>;
  onEvent(listener: (event: DeviceSyncServerEvent) => void): () => void;
  answerReplace(accept: boolean): void;
}

interface PendingReplace {
  state: "pending" | "accepted" | "declined";
  package: OwnerPackage;
  inventory: SyncInventory;
  requestedAt: number;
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

function emptySummary(): ApplySummary {
  return {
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
}

/**
 * The desktop side of device sync while the sync window is open: a small HTTP
 * server on the home network that pairs a phone with a six-digit code and
 * exchanges owner-layer packages. It closes with the window; nothing listens
 * outside it.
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
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(now().getTime() + codeTtlMs).toISOString();
  let failedAttempts = 0;
  let closed = false;
  const pendingReplaces = new Map<string, PendingReplace>();
  const uploadedImages = new Map<string, number>();
  const listeners = new Set<(event: DeviceSyncServerEvent) => void>();

  function emit(event: DeviceSyncServerEvent): void {
    for (const listener of listeners) listener(event);
  }

  function pairingOpen(): boolean {
    return !closed && now().getTime() < Date.parse(expiresAt) && failedAttempts < maxAttempts;
  }

  function requirePairing(): void {
    if (!pairingOpen()) {
      throw new HttpError(403, "Код неверен или устарел — откройте окно синхронизации заново");
    }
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
      throw new HttpError(403, "Код неверен или устарел — откройте окно синхронизации заново");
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
    void row;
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

  async function serverReply(
    inventory: SyncInventory,
    time: Date,
    full = false,
  ): Promise<OwnerPackage> {
    const serverInventory = await repositories.deviceSync.readInventory();
    return repositories.deviceSync.buildOwnerPackage({
      device,
      onlyStubs: full ? [] : missingIds(inventory, serverInventory),
      vacancyIds: full ? [] : missingVacancyIds(inventory, serverInventory),
      ocrKeys: full ? [] : missingOcrKeys(inventory, serverInventory),
      full,
      now: time,
    });
  }

  function emitProgress(deviceId: string, progress: SyncProgress): void {
    emit({ kind: "progress", deviceId, progress });
  }

  async function handleImagesUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const deviceRow = await authenticate(req);
    const body = await readJson(req);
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
    const stored = await repositories.deviceSync.applyImages(images, now());
    const done = (uploadedImages.get(deviceRow.id) ?? 0) + images.length;
    uploadedImages.set(deviceRow.id, done);
    const total =
      typeof body.total === "number" && body.total > 0 ? Math.max(body.total, done) : done;
    emitProgress(deviceRow.id, { stage: "upload", done, total });
    sendJson(req, res, 200, { status: "ok", stored });
  }

  async function handleImagesDownload(req: IncomingMessage, res: ServerResponse, query: string): Promise<void> {
    await authenticate(req);
    const raw = new URLSearchParams(query).get("hashes") ?? "";
    const hashes = raw
      .split(",")
      .map((hash) => hash.trim())
      .filter((hash) => hash !== "");
    if (hashes.length === 0) throw new HttpError(400, "Не указаны картинки");
    if (hashes.length > IMAGE_BATCH_LIMIT) {
      throw new HttpError(413, "Слишком много картинок за один запрос");
    }
    const images = await repositories.deviceSync.getImages(hashes);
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

    if (mode === "merge") {
      uploadedImages.delete(deviceRow.id);
      emitProgress(deviceRow.id, { stage: "exchange", done: 0, total: 1 });
      const summary = await repositories.deviceSync.applyOwnerPackage(incoming, time);
      emitProgress(deviceRow.id, { stage: "exchange", done: 1, total: 1 });
      const reply = await serverReply(inventory, time);
      await repositories.deviceSync.touchDevice(deviceRow.id, time);
      emit({ kind: "done", deviceId: deviceRow.id, summary });
      sendJson(req, res, 200, { status: "ok", package: reply, summary, serverTime: time.toISOString() });
      return;
    }

    if (mode === "server-source") {
      emitProgress(deviceRow.id, { stage: "exchange", done: 0, total: 1 });
      const reply = await serverReply(inventory, time, true);
      emitProgress(deviceRow.id, { stage: "exchange", done: 1, total: 1 });
      await repositories.deviceSync.touchDevice(deviceRow.id, time);
      const summary = emptySummary();
      emit({ kind: "done", deviceId: deviceRow.id, summary });
      sendJson(req, res, 200, { status: "ok", package: reply, summary, serverTime: time.toISOString() });
      return;
    }

    const pending = pendingReplaces.get(deviceRow.id);
    if (pending === undefined) {
      pendingReplaces.set(deviceRow.id, {
        state: "pending",
        package: incoming,
        inventory,
        requestedAt: time.getTime(),
      });
      emit({ kind: "pending-replace", deviceId: deviceRow.id, deviceName: deviceRow.name });
      sendJson(req, res, 202, { status: "awaiting-confirmation" });
      return;
    }
    if (pending.state === "pending") {
      if (time.getTime() - pending.requestedAt > replaceTimeoutMs) {
        pendingReplaces.delete(deviceRow.id);
        throw new HttpError(408, "Время подтверждения истекло");
      }
      sendJson(req, res, 202, { status: "awaiting-confirmation" });
      return;
    }
    if (pending.state === "declined") {
      pendingReplaces.delete(deviceRow.id);
      throw new HttpError(403, "Замена данных на компьютере отклонена");
    }
    pendingReplaces.delete(deviceRow.id);
    uploadedImages.delete(deviceRow.id);
    emitProgress(deviceRow.id, { stage: "exchange", done: 0, total: 1 });
    const summary = await repositories.deviceSync.applyOwnerPackage(pending.package, time, {
      replace: true,
    });
    emitProgress(deviceRow.id, { stage: "exchange", done: 1, total: 1 });
    const reply = await serverReply(pending.inventory, time);
    await repositories.deviceSync.touchDevice(deviceRow.id, time);
    emit({ kind: "done", deviceId: deviceRow.id, summary });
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
    code,
    expiresAt,
    url: `http://${bind === "0.0.0.0" || bind === "::" ? "127.0.0.1" : bind}:${port}`,
    async close(): Promise<void> {
      closed = true;
      pendingReplaces.clear();
      uploadedImages.clear();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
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
  };
}
