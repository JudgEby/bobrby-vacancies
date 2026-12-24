import {
  ACTION_LOG_LIMIT,
  parseBatch,
  parseTagSnapshot,
  type ActionChip,
  type ActionLogEntry,
  type LoggedAction,
  type NewAction,
} from "../../core/domain/action-log";
import type { PreparedVacancy } from "../../core/domain/cards";
import { decodeTagAlias, encodeTagAlias } from "../../core/domain/device-sync";
import {
  TagNameTakenError,
  TagNotFoundError,
  UnknownVacancyError,
} from "../../core/domain/errors";
import { pluralVacancies } from "../../core/domain/format";
import type {
  ListWindow,
  TagRef,
  TagSnapshot,
  TagSummary,
  UpsertManyResult,
  UpsertResult,
  VacancyContactRow,
  VacancyDetail,
  VacancyFacts,
  VacancyStatus,
  VacancySummary,
  VacancyTab,
} from "../../core/domain/models";
import { STALE_LOCK_MINUTES, SyncLockedError } from "../../core/domain/sync";
import type { SyncRun, SyncRunPatch, SyncRunStatus } from "../../core/domain/sync";
import {
  EMPTY_TAG_FILTER,
  UNTAGGED_TAG_FILTER,
  isTagFilterActive,
  parseTagFilter,
  type TagFilterState,
} from "../../core/domain/tag-filter";
import { normaliseTagName, sortTags, tagNameKey } from "../../core/domain/tags";
import type {
  CachedOcrRow,
  ContactTextUpdate,
  OcrCandidate,
  Repositories,
} from "../../core/ports/repositories";
import { matchesQuery } from "../../lib/search";
import { bytesOf, bytesToBase64 } from "./bytes";
import { createCapacitorDeviceSyncRepository } from "./device-sync";
import type { SqlDriver, SqlRow, SqlValue } from "./sql-driver";

/**
 * The Capacitor repository adapter: the same SQL and the same contracts as the
 * desktop `adapters/desktop/repositories.ts`, written against the async
 * `SqlDriver` so it runs over the phone's SQLite bridge.
 *
 * One promise queue serialises every call. A transaction holds the queue while
 * its `begin` .. `commit` runs. The browser has no `AsyncLocalStorage`, so the
 * "outer repositories inside transaction work" guard is a flag around the
 * synchronous invocation of the work callback: a call made right there is
 * rejected instead of queueing behind the open transaction; calls from outside
 * queue as usual. The `tx` repositories passed to the work callback always run.
 */
export function createCapacitorRepositories(driver: SqlDriver): Repositories {
  const deviceSyncRepo = createCapacitorDeviceSyncRepository(driver);
  let queue: Promise<unknown> = Promise.resolve();
  let insideWork = false;

  function enqueue<T>(work: () => T | Promise<T>): Promise<T> {
    const run = queue.then(work, work);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const all = (sql: string, params: SqlValue[] = []): Promise<SqlRow[]> =>
    driver.query(sql, params);

  async function first(sql: string, params: SqlValue[] = []): Promise<SqlRow | undefined> {
    const rows = await driver.query(sql, params);
    return rows[0];
  }

  function isUniqueViolation(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes("UNIQUE constraint failed");
  }

  // ---------------------------------------------------------------------------
  // Vacancies
  // ---------------------------------------------------------------------------

  async function writePreparedVacancy(
    prepared: PreparedVacancy,
    now: Date,
  ): Promise<UpsertResult> {
    const nowIso = now.toISOString();
    const hash = prepared.contentHash;
    const existing = await first(
      "SELECT id, content_hash FROM vacancies WHERE external_id = ?",
      [prepared.externalId],
    );

    let id: number;
    let inserted = false;
    let contentUpdated = false;

    if (existing === undefined) {
      const info = await driver.run(
        `INSERT INTO vacancies (
           external_id, url, title, description_html, description_text,
           salary_raw, contact_name, company, company_url, unp, city,
           published_raw, published_at, is_vip,
           first_seen_at, last_seen_at, removed_at, content_hash
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        [
          prepared.externalId,
          prepared.url,
          prepared.title,
          prepared.descriptionHtml,
          prepared.descriptionText,
          prepared.salaryRaw,
          prepared.contactName,
          prepared.company,
          prepared.companyUrl,
          prepared.unp,
          prepared.city,
          prepared.publishedRaw,
          prepared.publishedAt,
          prepared.isVip ? 1 : 0,
          nowIso,
          nowIso,
          hash,
        ],
      );
      id = info.lastId;
      inserted = true;
    } else {
      id = Number(existing.id);
      contentUpdated = existing.content_hash !== hash;
      await driver.run(
        `UPDATE vacancies SET
           url = ?, title = ?, description_html = ?, description_text = ?,
           salary_raw = ?, contact_name = ?, company = ?, company_url = ?,
           unp = ?, city = ?, published_raw = ?, published_at = ?, is_vip = ?,
           last_seen_at = ?, removed_at = NULL, content_hash = ?
         WHERE id = ?`,
        [
          prepared.url,
          prepared.title,
          prepared.descriptionHtml,
          prepared.descriptionText,
          prepared.salaryRaw,
          prepared.contactName,
          prepared.company,
          prepared.companyUrl,
          prepared.unp,
          prepared.city,
          prepared.publishedRaw,
          prepared.publishedAt,
          prepared.isVip ? 1 : 0,
          nowIso,
          hash,
          id,
        ],
      );
    }

    const rememberedRows = await all(
      "SELECT kind, image_hash, value, value_raw, valid FROM vacancy_contacts WHERE vacancy_id = ?",
      [id],
    );
    const remembered = new Map<string, SqlRow>(
      rememberedRows.map((row) => [`${row.kind as string}\u0000${row.image_hash as string}`, row]),
    );
    await driver.run("DELETE FROM vacancy_contacts WHERE vacancy_id = ?", [id]);
    for (const contact of prepared.contacts) {
      if (contact.hasImage) {
        await driver.run(
          "INSERT OR IGNORE INTO contact_images (image_hash, bytes, created_at) VALUES (?, ?, ?)",
          [contact.imageHash, contact.bytes, nowIso],
        );
      }
      const key = `${contact.kind}\u0000${contact.imageHash}`;
      const previous = remembered.get(key);
      await driver.run(
        `INSERT INTO vacancy_contacts
           (vacancy_id, kind, position, operator, image_hash, value, value_raw, valid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          contact.kind,
          contact.position,
          contact.operator,
          contact.imageHash,
          (previous?.value as string | null | undefined) ?? null,
          (previous?.value_raw as string | null | undefined) ?? null,
          Number(previous?.valid ?? 0),
        ],
      );
    }

    return { id, inserted, contentUpdated };
  }

  // Bound variables per statement stay well under SQLite's 999-parameter
  // limit of older Android builds: 17 columns per vacancy, 8 per contact.
  const VACANCY_INSERT_ROWS = 40;
  const CONTACT_INSERT_ROWS = 100;
  const IMAGE_INSERT_ROWS = 100;
  const IMAGE_BATCH_BYTES = 512 * 1024;
  const ID_BATCH_ROWS = 500;

  function chunkRows<T>(rows: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let start = 0; start < rows.length; start += size) {
      chunks.push(rows.slice(start, start + size));
    }
    return chunks;
  }

  function rowPlaceholders(rowCount: number, columns: number): string {
    const row = `(${Array.from({ length: columns }, () => "?").join(", ")})`;
    return Array.from({ length: rowCount }, () => row).join(", ");
  }

  interface ExistingVacancyRow {
    id: number;
    contentHash: string;
    url: string;
    publishedAt: string;
  }

  interface ExistingContactRow {
    vacancyId: number;
    kind: string;
    position: number;
    operator: string | null;
    imageHash: string;
    value: string | null;
    valueRaw: string | null;
    valid: number;
  }

  interface ContactInsert {
    vacancyId: number;
    kind: string;
    position: number;
    operator: string | null;
    imageHash: string;
    value: string | null;
    valueRaw: string | null;
    valid: number;
  }

  function sameContacts(
    existing: ExistingContactRow[],
    wanted: PreparedVacancy["contacts"],
  ): boolean {
    if (existing.length !== wanted.length) return false;
    for (let index = 0; index < wanted.length; index += 1) {
      const row = existing[index];
      const contact = wanted[index];
      if (
        row.kind !== contact.kind ||
        row.position !== contact.position ||
        row.operator !== contact.operator ||
        row.imageHash !== contact.imageHash
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * The phone's crawl write. The same rows as doing `upsert` once per card,
   * but the whole crawl crosses the JavaScript bridge in a few batch calls
   * instead of several calls per vacancy: unchanged vacancies only refresh
   * `last_seen_at`, new vacancies and their contacts/images go in multi-row
   * inserts, and contacts are rewritten only when their card set changed.
   */
  async function writePreparedVacancies(
    items: PreparedVacancy[],
    now: Date,
  ): Promise<UpsertManyResult> {
    if (items.length === 0) return { inserted: 0, updated: 0 };
    const nowIso = now.toISOString();

    // Sequential upserts let a repeated card overwrite the earlier one and
    // count as an update; keep that result with one row per vacancy.
    const order: string[] = [];
    const latestByExternal = new Map<string, PreparedVacancy>();
    for (const item of items) {
      if (!latestByExternal.has(item.externalId)) order.push(item.externalId);
      latestByExternal.set(item.externalId, item);
    }
    const cards = order.map((externalId) => latestByExternal.get(externalId) as PreparedVacancy);
    const duplicateCount = items.length - cards.length;

    const vacancyRows = await all(
      "SELECT id, external_id, content_hash, url, published_at FROM vacancies",
    );
    const existingByExternal = new Map<string, ExistingVacancyRow>();
    for (const row of vacancyRows) {
      existingByExternal.set(String(row.external_id), {
        id: Number(row.id),
        contentHash: String(row.content_hash),
        url: String(row.url),
        publishedAt: String(row.published_at),
      });
    }

    const existingIds = new Set<number>();
    for (const item of cards) {
      const existing = existingByExternal.get(item.externalId);
      if (existing !== undefined) existingIds.add(existing.id);
    }

    const contactsByVacancy = new Map<number, ExistingContactRow[]>();
    if (existingIds.size > 0) {
      const contactRows = await all(
        `SELECT vacancy_id, kind, position, operator, image_hash, value, value_raw, valid
         FROM vacancy_contacts ORDER BY vacancy_id, position, id`,
      );
      for (const row of contactRows) {
        const vacancyId = Number(row.vacancy_id);
        if (!existingIds.has(vacancyId)) continue;
        const list = contactsByVacancy.get(vacancyId) ?? [];
        list.push({
          vacancyId,
          kind: String(row.kind),
          position: Number(row.position),
          operator: (row.operator as string | null) ?? null,
          imageHash: String(row.image_hash),
          value: (row.value as string | null) ?? null,
          valueRaw: (row.value_raw as string | null) ?? null,
          valid: Number(row.valid),
        });
        contactsByVacancy.set(vacancyId, list);
      }
    }

    const newItems: PreparedVacancy[] = [];
    const unchangedIds: number[] = [];
    const changedExisting: Array<{ id: number; item: PreparedVacancy }> = [];
    const rewrittenContacts: Array<{
      id: number;
      item: PreparedVacancy;
      remembered: Map<string, ExistingContactRow>;
    }> = [];

    for (const item of cards) {
      const existing = existingByExternal.get(item.externalId);
      if (existing === undefined) {
        newItems.push(item);
        continue;
      }
      const rowChanged =
        existing.contentHash !== item.contentHash ||
        existing.url !== item.url ||
        existing.publishedAt !== item.publishedAt;
      if (rowChanged) changedExisting.push({ id: existing.id, item });
      else unchangedIds.push(existing.id);

      const current = contactsByVacancy.get(existing.id) ?? [];
      if (!sameContacts(current, item.contacts)) {
        const remembered = new Map<string, ExistingContactRow>();
        for (const row of current) {
          remembered.set(`${row.kind}\u0000${row.imageHash}`, row);
        }
        rewrittenContacts.push({ id: existing.id, item, remembered });
      }
    }

    const rewrittenVacancyIds = rewrittenContacts.map((entry) => entry.id);
    const rewrittenIdSet = new Set(rewrittenVacancyIds);
    const images = new Map<string, Uint8Array>();
    // An interrupted image transfer (device sync stores contacts and images in
    // separate transactions) can leave a contact row without its picture. The
    // old per-card upsert re-ran INSERT OR IGNORE on every crawl, so repair
    // such gaps here without sending images that are already stored.
    const repairContacts: PreparedVacancy["contacts"] = [];
    for (const item of cards) {
      const existing = existingByExternal.get(item.externalId);
      if (existing === undefined || rewrittenIdSet.has(existing.id)) continue;
      for (const contact of item.contacts) {
        if (contact.hasImage) repairContacts.push(contact);
      }
    }
    if (repairContacts.length > 0) {
      const installedRows = await all("SELECT image_hash FROM contact_images");
      const installed = new Set(installedRows.map((row) => String(row.image_hash)));
      for (const contact of repairContacts) {
        if (!installed.has(contact.imageHash)) {
          images.set(contact.imageHash, contact.bytes);
        }
      }
    }

    // Existing rows whose content did not change only need to look seen now.
    for (const chunk of chunkRows(unchangedIds, ID_BATCH_ROWS)) {
      await driver.run(
        `UPDATE vacancies SET last_seen_at = ?, removed_at = NULL
         WHERE id IN (${Array.from({ length: chunk.length }, () => "?").join(", ")})`,
        [nowIso, ...chunk],
      );
    }

    for (const { id, item } of changedExisting) {
      await driver.run(
        `UPDATE vacancies SET
           url = ?, title = ?, description_html = ?, description_text = ?,
           salary_raw = ?, contact_name = ?, company = ?, company_url = ?,
           unp = ?, city = ?, published_raw = ?, published_at = ?, is_vip = ?,
           last_seen_at = ?, removed_at = NULL, content_hash = ?
         WHERE id = ?`,
        [
          item.url,
          item.title,
          item.descriptionHtml,
          item.descriptionText,
          item.salaryRaw,
          item.contactName,
          item.company,
          item.companyUrl,
          item.unp,
          item.city,
          item.publishedRaw,
          item.publishedAt,
          item.isVip ? 1 : 0,
          nowIso,
          item.contentHash,
          id,
        ],
      );
    }

    const newIdsByExternal = new Map<string, number>();
    if (newItems.length > 0) {
      for (const chunk of chunkRows(newItems, VACANCY_INSERT_ROWS)) {
        const params: SqlValue[] = [];
        for (const item of chunk) {
          params.push(
            item.externalId,
            item.url,
            item.title,
            item.descriptionHtml,
            item.descriptionText,
            item.salaryRaw,
            item.contactName,
            item.company,
            item.companyUrl,
            item.unp,
            item.city,
            item.publishedRaw,
            item.publishedAt,
            item.isVip ? 1 : 0,
            nowIso,
            nowIso,
            item.contentHash,
          );
        }
        const vacancyRow = `(${Array.from({ length: 16 }, () => "?").join(", ")}, NULL, ?)`;
        await driver.run(
          `INSERT INTO vacancies (
             external_id, url, title, description_html, description_text,
             salary_raw, contact_name, company, company_url, unp, city,
             published_raw, published_at, is_vip,
             first_seen_at, last_seen_at, removed_at, content_hash
           ) VALUES ${Array.from({ length: chunk.length }, () => vacancyRow).join(", ")}`,
          params,
        );
      }
      const wantedExternal = new Set(newItems.map((item) => item.externalId));
      const insertedRows = await all("SELECT id, external_id FROM vacancies");
      for (const row of insertedRows) {
        const externalId = String(row.external_id);
        if (wantedExternal.has(externalId)) {
          newIdsByExternal.set(externalId, Number(row.id));
        }
      }
    }

    const contactInserts: ContactInsert[] = [];

    for (const item of newItems) {
      const id = newIdsByExternal.get(item.externalId);
      if (id === undefined) throw new Error(`vacancy ${item.externalId} was not inserted`);
      for (const contact of item.contacts) {
        contactInserts.push({
          vacancyId: id,
          kind: contact.kind,
          position: contact.position,
          operator: contact.operator,
          imageHash: contact.imageHash,
          value: null,
          valueRaw: null,
          valid: 0,
        });
        if (contact.hasImage) images.set(contact.imageHash, contact.bytes);
      }
    }

    for (const chunk of chunkRows(rewrittenVacancyIds, ID_BATCH_ROWS)) {
      await driver.run(
        `DELETE FROM vacancy_contacts
         WHERE vacancy_id IN (${Array.from({ length: chunk.length }, () => "?").join(", ")})`,
        chunk,
      );
    }
    for (const { id, item, remembered } of rewrittenContacts) {
      for (const contact of item.contacts) {
        const previous = remembered.get(`${contact.kind}\u0000${contact.imageHash}`);
        contactInserts.push({
          vacancyId: id,
          kind: contact.kind,
          position: contact.position,
          operator: contact.operator,
          imageHash: contact.imageHash,
          value: previous?.value ?? null,
          valueRaw: previous?.valueRaw ?? null,
          valid: Number(previous?.valid ?? 0),
        });
        if (contact.hasImage) images.set(contact.imageHash, contact.bytes);
      }
    }

    for (const chunk of chunkRows(contactInserts, CONTACT_INSERT_ROWS)) {
      const params: SqlValue[] = [];
      for (const contact of chunk) {
        params.push(
          contact.vacancyId,
          contact.kind,
          contact.position,
          contact.operator,
          contact.imageHash,
          contact.value,
          contact.valueRaw,
          contact.valid,
        );
      }
      await driver.run(
        `INSERT INTO vacancy_contacts
           (vacancy_id, kind, position, operator, image_hash, value, value_raw, valid)
         VALUES ${rowPlaceholders(chunk.length, 8)}`,
        params,
      );
    }

    const imageRows = Array.from(images.entries(), ([hash, bytes]) => ({ hash, bytes }));
    let imageBatch: typeof imageRows = [];
    let imageBytes = 0;
    const flushImages = async (): Promise<void> => {
      if (imageBatch.length === 0) return;
      const params: SqlValue[] = [];
      for (const row of imageBatch) params.push(row.hash, row.bytes, nowIso);
      await driver.run(
        `INSERT OR IGNORE INTO contact_images (image_hash, bytes, created_at)
         VALUES ${rowPlaceholders(imageBatch.length, 3)}`,
        params,
      );
      imageBatch = [];
      imageBytes = 0;
    };
    for (const row of imageRows) {
      if (
        imageBatch.length >= IMAGE_INSERT_ROWS ||
        (imageBatch.length > 0 && imageBytes + row.bytes.byteLength > IMAGE_BATCH_BYTES)
      ) {
        await flushImages();
      }
      imageBatch.push(row);
      imageBytes += row.bytes.byteLength;
    }
    await flushImages();

    return {
      inserted: newItems.length,
      updated: cards.length - newItems.length + duplicateCount,
    };
  }

  async function archiveMissing(runStartedAt: Date, now: Date): Promise<number> {
    const info = await driver.run(
      `UPDATE vacancies SET removed_at = ?
       WHERE removed_at IS NULL AND last_seen_at < ?`,
      [now.toISOString(), runStartedAt.toISOString()],
    );
    return info.changes;
  }

  async function setVacancyState(
    vacancyId: number,
    patch: { status?: VacancyStatus; note?: string | null },
    now: Date,
  ): Promise<void> {
    const exists = await first("SELECT 1 FROM vacancies WHERE id = ?", [vacancyId]);
    if (exists === undefined) throw new UnknownVacancyError(vacancyId);

    const current = await first("SELECT status, note FROM vacancy_state WHERE vacancy_id = ?", [
      vacancyId,
    ]);
    const status = patch.status ?? (current?.status as VacancyStatus | undefined) ?? "none";
    const note =
      patch.note !== undefined ? patch.note : ((current?.note as string | null | undefined) ?? null);

    await driver.run(
      `INSERT INTO vacancy_state (vacancy_id, status, note, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(vacancy_id) DO UPDATE SET
         status = excluded.status,
         note = excluded.note,
         updated_at = excluded.updated_at`,
      [vacancyId, status, note, now.toISOString()],
    );
  }

  async function writeTombstone(
    entity: "employer" | "tag" | "vacancy-tag" | "tag-alias" | "tag-alias-break",
    key: string,
    deletedAt: string,
  ): Promise<void> {
    await driver.run(
      `INSERT INTO sync_tombstones (entity, key, deleted_at) VALUES (?, ?, ?)
       ON CONFLICT(entity, key) DO UPDATE SET deleted_at = excluded.deleted_at
       WHERE excluded.deleted_at > sync_tombstones.deleted_at`,
      [entity, key, deletedAt],
    );
  }

  async function clearTombstone(
    entity: "employer" | "tag" | "vacancy-tag" | "tag-alias",
    key: string,
  ): Promise<void> {
    await driver.run("DELETE FROM sync_tombstones WHERE entity = ? AND key = ?", [entity, key]);
  }

  async function breakTagAliases(key: string, stamp: string): Promise<void> {
    const rows = await all("SELECT key FROM sync_tombstones WHERE entity = 'tag-alias'");
    for (const row of rows) {
      const pair = decodeTagAlias(String(row.key));
      if (pair !== null && (pair.from === key || pair.to === key)) {
        await writeTombstone("tag-alias-break", String(row.key), stamp);
      }
    }
  }

  async function hideEmployer(unp: string, company: string | null, now: Date): Promise<void> {
    await driver.run(
      `INSERT INTO employer_hidden (unp, company, created_at) VALUES (?, ?, ?)
       ON CONFLICT(unp) DO UPDATE SET company = excluded.company, created_at = excluded.created_at`,
      [unp, company, now.toISOString()],
    );
    await clearTombstone("employer", unp);
  }

  async function unhideEmployer(unp: string, now?: Date): Promise<number> {
    const info = await driver.run("DELETE FROM employer_hidden WHERE unp = ?", [unp]);
    if (info.changes > 0) {
      await writeTombstone("employer", unp, (now ?? new Date()).toISOString());
    }
    return info.changes;
  }

  async function getHiddenEmployer(unp: string): Promise<{ company: string | null } | null> {
    const row = await first("SELECT company FROM employer_hidden WHERE unp = ?", [unp]);
    if (row === undefined) return null;
    return { company: (row.company as string | null) ?? null };
  }

  // ---------------------------------------------------------------------------
  // Tags
  // ---------------------------------------------------------------------------

  function toTagRef(row: SqlRow): TagRef {
    return { id: Number(row.id), name: row.name as string, color: row.color as string };
  }

  async function listTags(): Promise<TagSummary[]> {
    const rows = await all(
      `SELECT t.id, t.name, t.color, COUNT(vt.vacancy_id) AS count
       FROM tags t
       LEFT JOIN vacancy_tags vt ON vt.tag_id = t.id
       GROUP BY t.id`,
    );
    return sortTags(rows.map((row) => ({ ...toTagRef(row), count: Number(row.count) })));
  }

  async function getTag(id: number): Promise<TagRef | null> {
    const row = await first("SELECT id, name, color FROM tags WHERE id = ?", [id]);
    return row === undefined ? null : toTagRef(row);
  }

  async function knownTagIds(): Promise<number[]> {
    const rows = await all("SELECT id FROM tags");
    return rows.map((row) => Number(row.id));
  }

  async function createTag(name: string, color: string, now: Date): Promise<TagRef> {
    const normalised = normaliseTagName(name);
    if (normalised === "") throw new RangeError("tag name must not be empty");
    const key = tagNameKey(normalised);
    try {
      const stamp = now.toISOString();
      const info = await driver.run(
        "INSERT INTO tags (name, name_key, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        [normalised, key, color, stamp, stamp],
      );
      await clearTombstone("tag", key);
      await breakTagAliases(key, stamp);
      return { id: info.lastId, name: normalised, color };
    } catch (error) {
      if (isUniqueViolation(error)) throw new TagNameTakenError(normalised);
      throw error;
    }
  }

  async function updateTag(
    id: number,
    name: string,
    color: string,
    now?: Date,
  ): Promise<TagRef> {
    const existing = await first("SELECT id, name_key FROM tags WHERE id = ?", [id]);
    if (existing === undefined) throw new TagNotFoundError(id);
    const normalised = normaliseTagName(name);
    if (normalised === "") throw new RangeError("tag name must not be empty");
    const nextKey = tagNameKey(normalised);
    const stamp = (now ?? new Date()).toISOString();
    try {
      await driver.run(
        "UPDATE tags SET name = ?, name_key = ?, color = ?, updated_at = ? WHERE id = ?",
        [normalised, nextKey, color, stamp, id],
      );
      if (nextKey !== String(existing.name_key)) {
        await breakTagAliases(nextKey, stamp);
        await writeTombstone("tag", String(existing.name_key), stamp);
        await writeTombstone(
          "tag-alias",
          encodeTagAlias(String(existing.name_key), nextKey),
          stamp,
        );
      }
      await clearTombstone("tag", nextKey);
    } catch (error) {
      if (isUniqueViolation(error)) throw new TagNameTakenError(normalised);
      throw error;
    }
    return { id, name: normalised, color };
  }

  async function restoreTag(snapshot: TagSnapshot, now: Date): Promise<TagRef> {
    const key = tagNameKey(snapshot.name);
    const stamp = now.toISOString();
    try {
      await driver.run(
        "INSERT INTO tags (id, name, name_key, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        [snapshot.id, snapshot.name, key, snapshot.color, stamp, stamp],
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new TagNameTakenError(snapshot.name);
      throw error;
    }
    await clearTombstone("tag", key);
    const existing: Array<{ id: number; externalId: string }> = [];
    for (const chunk of chunkRows([...new Set(snapshot.vacancyIds)], 500)) {
      const marks = chunk.map(() => "?").join(", ");
      const rows = await all(
        `SELECT id, external_id FROM vacancies WHERE id IN (${marks})`,
        chunk,
      );
      for (const row of rows) {
        existing.push({ id: Number(row.id), externalId: String(row.external_id) });
      }
    }
    for (const chunk of chunkRows(existing, 100)) {
      const params: SqlValue[] = [];
      for (const row of chunk) params.push(row.id, snapshot.id, stamp);
      await driver.run(
        `INSERT OR IGNORE INTO vacancy_tags (vacancy_id, tag_id, created_at)
         VALUES ${rowPlaceholders(chunk.length, 3)}`,
        params,
      );
    }
    for (const chunk of chunkRows(existing, 500)) {
      const keys = chunk.map((row) => `${row.externalId}:${key}`);
      const marks = keys.map(() => "?").join(", ");
      await driver.run(
        `DELETE FROM sync_tombstones WHERE entity = 'vacancy-tag' AND key IN (${marks})`,
        keys,
      );
    }
    return { id: snapshot.id, name: snapshot.name, color: snapshot.color };
  }

  async function deleteTag(id: number, now?: Date): Promise<TagRef> {
    const existing = await first("SELECT id, name, name_key, color FROM tags WHERE id = ?", [id]);
    if (existing === undefined) throw new TagNotFoundError(id);
    await driver.run("DELETE FROM tags WHERE id = ?", [id]);
    await writeTombstone("tag", String(existing.name_key), (now ?? new Date()).toISOString());
    return toTagRef(existing);
  }

  async function vacancyIdsForTag(tagId: number): Promise<number[]> {
    const rows = await all("SELECT vacancy_id FROM vacancy_tags WHERE tag_id = ?", [tagId]);
    return rows.map((row) => Number(row.vacancy_id));
  }

  async function setVacancyTag(
    vacancyId: number,
    tagId: number,
    attached: boolean,
    now: Date,
  ): Promise<void> {
    const stamp = now.toISOString();
    const vacancy = await first("SELECT external_id FROM vacancies WHERE id = ?", [vacancyId]);
    const tag = await first("SELECT name_key FROM tags WHERE id = ?", [tagId]);
    const key =
      vacancy !== undefined && tag !== undefined
        ? `${String(vacancy.external_id)}:${String(tag.name_key)}`
        : null;
    if (attached) {
      await driver.run(
        "INSERT OR IGNORE INTO vacancy_tags (vacancy_id, tag_id, created_at) VALUES (?, ?, ?)",
        [vacancyId, tagId, stamp],
      );
      if (key !== null) await clearTombstone("vacancy-tag", key);
    } else {
      await driver.run("DELETE FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?", [
        vacancyId,
        tagId,
      ]);
      if (key !== null) await writeTombstone("vacancy-tag", key, stamp);
    }
  }

  async function tagsForVacancies(vacancyIds: number[]): Promise<Map<number, TagRef[]>> {
    const grouped = new Map<number, TagRef[]>();
    if (vacancyIds.length === 0) return grouped;
    const placeholders = vacancyIds.map(() => "?").join(", ");
    const rows = await all(
      `SELECT vt.vacancy_id, t.id, t.name, t.color
       FROM vacancy_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.vacancy_id IN (${placeholders})`,
      vacancyIds,
    );
    for (const row of rows) {
      const vacancyId = Number(row.vacancy_id);
      const list = grouped.get(vacancyId) ?? [];
      list.push(toTagRef(row));
      grouped.set(vacancyId, list);
    }
    for (const [id, list] of grouped) grouped.set(id, sortTags(list));
    return grouped;
  }

  async function resolveTagFilter(
    rawTags: string | string[] | undefined,
    rawMode: string | string[] | undefined,
  ): Promise<TagFilterState> {
    const parsed = parseTagFilter(rawTags, rawMode);
    if (parsed.mode === "untagged") return UNTAGGED_TAG_FILTER;
    if (parsed.ids.length === 0) return EMPTY_TAG_FILTER;
    const known = new Set(await knownTagIds());
    const ids = parsed.ids.filter((id) => known.has(id));
    return ids.length === 0 ? EMPTY_TAG_FILTER : { ids, mode: parsed.mode };
  }

  // ---------------------------------------------------------------------------
  // List and detail reads
  // ---------------------------------------------------------------------------

  const NEW_WINDOW_DAYS = 3;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const HIDDEN_EMPLOYER =
    "(v.unp IS NULL OR v.unp NOT IN (SELECT unp FROM employer_hidden))";

  const TAB_PREDICATE: Record<VacancyTab, string> = {
    unmarked: `v.removed_at IS NULL AND COALESCE(s.status, 'none') = 'none' AND ${HIDDEN_EMPLOYER}`,
    all: `v.removed_at IS NULL AND COALESCE(s.status, 'none') <> 'hidden' AND ${HIDDEN_EMPLOYER}`,
    new: `v.removed_at IS NULL AND COALESCE(s.status, 'none') <> 'hidden' AND ${HIDDEN_EMPLOYER} AND v.first_seen_at >= ?`,
    favorite: `COALESCE(s.status, 'none') = 'favorite'`,
    responded: `COALESCE(s.status, 'none') = 'responded'`,
    archived: `v.removed_at IS NOT NULL AND COALESCE(s.status, 'none') <> 'hidden'`,
    hidden: `(COALESCE(s.status, 'none') = 'hidden' OR v.unp IN (SELECT unp FROM employer_hidden))`,
  };

  const SUMMARY_COLUMNS = `
    v.id, v.external_id, v.url, v.title,
    v.salary_raw, v.contact_name, v.company, v.company_url, v.unp, v.city,
    v.description_text,
    v.published_raw, v.published_at, v.is_vip, v.first_seen_at, v.last_seen_at,
    v.removed_at, COALESCE(s.status, 'none') AS status, s.note
  `;

  const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, v.description_html`;

  interface VacancyDbRow {
    id: number;
    external_id: string;
    url: string;
    title: string;
    salary_raw: string | null;
    contact_name: string | null;
    company: string | null;
    company_url: string | null;
    unp: string | null;
    city: string | null;
    description_text: string;
    published_raw: string;
    published_at: string;
    is_vip: number;
    first_seen_at: string;
    last_seen_at: string;
    removed_at: string | null;
    status: VacancyStatus;
    note: string | null;
  }

  interface VacancyDetailDbRow extends VacancyDbRow {
    description_html: string;
  }

  interface ContactDbRow {
    id: number;
    vacancy_id: number;
    kind: "phone" | "email";
    position: number;
    operator: string | null;
    image_hash: string;
    value: string | null;
    value_raw: string | null;
    valid: number;
  }

  async function contactsByVacancy(
    vacancyIds: number[],
  ): Promise<Map<number, VacancyContactRow[]>> {
    const grouped = new Map<number, VacancyContactRow[]>();
    if (vacancyIds.length === 0) return grouped;
    const placeholders = vacancyIds.map(() => "?").join(", ");
    const rows = (await all(
      `SELECT id, vacancy_id, kind, position, operator, image_hash, value, value_raw, valid
       FROM vacancy_contacts
       WHERE vacancy_id IN (${placeholders})
       ORDER BY vacancy_id, position`,
      vacancyIds,
    )) as unknown as ContactDbRow[];
    for (const row of rows) {
      const list = grouped.get(row.vacancy_id) ?? [];
      list.push({
        id: row.id,
        kind: row.kind,
        position: row.position,
        operator: row.operator,
        imageHash: row.image_hash,
        value: row.value,
        valueRaw: row.value_raw,
        valid: row.valid === 1,
      });
      grouped.set(row.vacancy_id, list);
    }
    return grouped;
  }

  async function readContactImages(imageHashes: string[]): Promise<Map<string, string>> {
    const images = new Map<string, string>();
    if (imageHashes.length === 0) return images;
    const placeholders = imageHashes.map(() => "?").join(", ");
    const rows = await all(
      `SELECT image_hash, bytes FROM contact_images WHERE image_hash IN (${placeholders})`,
      imageHashes,
    );
    for (const row of rows) {
      images.set(row.image_hash as string, bytesToBase64(bytesOf(row.bytes)));
    }
    return images;
  }

  interface EmployerFacts {
    hidden: Set<string>;
    listings: Map<string, number>;
  }

  async function employerFacts(unps: string[]): Promise<EmployerFacts> {
    if (unps.length === 0) return { hidden: new Set(), listings: new Map() };
    const hidden = new Set(
      (await all("SELECT unp FROM employer_hidden")).map((row) => String(row.unp)),
    );
    const placeholders = unps.map(() => "?").join(", ");
    const counts = await all(
      `SELECT v.unp AS unp, COUNT(*) AS count
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE v.unp IN (${placeholders})
         AND v.removed_at IS NULL
         AND COALESCE(s.status, 'none') <> 'hidden'
         AND v.unp NOT IN (SELECT unp FROM employer_hidden)
       GROUP BY v.unp`,
      unps,
    );
    return {
      hidden,
      listings: new Map(counts.map((row) => [String(row.unp), Number(row.count)])),
    };
  }

  function unpsOf(rows: VacancyDbRow[]): string[] {
    return [...new Set(rows.map((row) => row.unp).filter((unp): unp is string => unp !== null))];
  }

  function toSummary(
    row: VacancyDbRow,
    contacts: VacancyContactRow[],
    newestFirstSeen: string,
    facts: EmployerFacts,
    tags: TagRef[],
  ): VacancySummary {
    return {
      id: row.id,
      externalId: row.external_id,
      url: row.url,
      title: row.title,
      company: row.company,
      salaryRaw: row.salary_raw,
      publishedAt: row.published_at,
      publishedRaw: row.published_raw,
      city: row.city,
      contactName: row.contact_name,
      descriptionText: row.description_text,
      isVip: row.is_vip === 1,
      isNew: row.first_seen_at >= newestFirstSeen,
      status: row.status,
      note: row.note,
      removedAt: row.removed_at,
      unp: row.unp,
      hiddenByEmployer: row.unp !== null && facts.hidden.has(row.unp),
      employerListings: row.unp === null ? 0 : (facts.listings.get(row.unp) ?? 0),
      contacts,
      tags,
    };
  }

  function tagClause(filter: TagFilterState): { sql: string; params: SqlValue[] } | null {
    if (!isTagFilterActive(filter)) return null;
    if (filter.mode === "untagged") {
      return {
        sql: "NOT EXISTS (SELECT 1 FROM vacancy_tags WHERE vacancy_id = v.id)",
        params: [],
      };
    }
    const marks = filter.ids.map(() => "?").join(", ");
    if (filter.mode === "none") {
      return {
        sql: `NOT EXISTS (SELECT 1 FROM vacancy_tags
                           WHERE vacancy_id = v.id AND tag_id IN (${marks}))`,
        params: [...filter.ids],
      };
    }
    if (filter.mode === "any") {
      return {
        sql: `v.id IN (SELECT vacancy_id FROM vacancy_tags WHERE tag_id IN (${marks}))`,
        params: [...filter.ids],
      };
    }
    return {
      sql: `v.id IN (SELECT vacancy_id FROM vacancy_tags WHERE tag_id IN (${marks})
                    GROUP BY vacancy_id HAVING COUNT(DISTINCT tag_id) = ?)`,
      params: [...filter.ids, filter.ids.length],
    };
  }

  function tabWhere(
    tab: VacancyTab,
    now: Date,
    filter: TagFilterState = EMPTY_TAG_FILTER,
  ): { sql: string; params: SqlValue[] } {
    const params: SqlValue[] = [];
    let sql = TAB_PREDICATE[tab];
    if (tab === "new") params.push(new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString());
    const clause = tagClause(filter);
    if (clause !== null) {
      sql = `${sql} AND ${clause.sql}`;
      params.push(...clause.params);
    }
    return { sql, params };
  }

  function rowMatches(row: VacancyDbRow, search: string): boolean {
    return matchesQuery(
      {
        title: row.title,
        company: row.company,
        contactName: row.contact_name,
        descriptionText: row.description_text,
      },
      search,
    );
  }

  async function selectTabRows(
    tab: VacancyTab,
    now: Date,
    filter: TagFilterState = EMPTY_TAG_FILTER,
  ): Promise<VacancyDbRow[]> {
    const where = tabWhere(tab, now, filter);
    return (await all(
      `SELECT ${SUMMARY_COLUMNS}
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${where.sql}
       ORDER BY v.published_at DESC, v.id DESC`,
      where.params,
    )) as unknown as VacancyDbRow[];
  }

  async function listVacancies(
    tab: VacancyTab,
    now: Date,
    slice: ListWindow = {},
  ): Promise<VacancySummary[]> {
    const search = slice.search?.trim() ?? "";
    const filter = slice.filter ?? EMPTY_TAG_FILTER;
    let rows: VacancyDbRow[];

    if (search === "") {
      const where = tabWhere(tab, now, filter);
      const params: SqlValue[] = [...where.params];
      if (slice.limit !== undefined) params.push(slice.limit, slice.offset ?? 0);
      const windowClause = slice.limit === undefined ? "" : " LIMIT ? OFFSET ?";
      rows = (await all(
        `SELECT ${SUMMARY_COLUMNS}
         FROM vacancies v
         LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
         WHERE ${where.sql}
         ORDER BY v.published_at DESC, v.id DESC${windowClause}`,
        params,
      )) as unknown as VacancyDbRow[];
    } else {
      const offset = slice.offset ?? 0;
      const matched = (await selectTabRows(tab, now, filter)).filter((row) =>
        rowMatches(row, search),
      );
      rows =
        slice.limit === undefined
          ? matched.slice(offset)
          : matched.slice(offset, offset + slice.limit);
    }

    const ids = rows.map((row) => row.id);
    const contacts = await contactsByVacancy(ids);
    const tags = await tagsForVacancies(ids);
    const facts = await employerFacts(unpsOf(rows));
    const newestFirstSeen = new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString();
    return rows.map((row) =>
      toSummary(
        row,
        contacts.get(row.id) ?? [],
        newestFirstSeen,
        facts,
        tags.get(row.id) ?? [],
      ),
    );
  }

  async function countVacancies(
    tab: VacancyTab,
    now: Date,
    search: string | null = null,
    filter: TagFilterState = EMPTY_TAG_FILTER,
  ): Promise<number> {
    const trimmed = search?.trim() ?? "";
    if (trimmed !== "") {
      return (await selectTabRows(tab, now, filter)).filter((row) => rowMatches(row, trimmed))
        .length;
    }

    const where = tabWhere(tab, now, filter);
    const row = await first(
      `SELECT COUNT(*) AS count
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${where.sql}`,
      where.params,
    );
    return Number(row?.count ?? 0);
  }

  async function hasAnyVacancy(): Promise<boolean> {
    const row = await first("SELECT 1 AS present FROM vacancies LIMIT 1");
    return row !== undefined;
  }

  async function getVacancy(id: number, now: Date): Promise<VacancyDetail | null> {
    const row = (await first(
      `SELECT ${DETAIL_COLUMNS}
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE v.id = ?`,
      [id],
    )) as unknown as VacancyDetailDbRow | undefined;
    if (row === undefined) return null;
    const contacts = (await contactsByVacancy([row.id])).get(row.id) ?? [];
    const tags = (await tagsForVacancies([row.id])).get(row.id) ?? [];
    return {
      ...toSummary(
        row,
        contacts,
        new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString(),
        await employerFacts(unpsOf([row])),
        tags,
      ),
      descriptionHtml: row.description_html,
      companyUrl: row.company_url,
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
    };
  }

  async function countTagsInTab(tab: VacancyTab, now: Date): Promise<TagSummary[]> {
    const params: SqlValue[] = [];
    if (tab === "new") params.push(new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString());
    const rows = await all(
      `SELECT t.id, t.name, t.color, COUNT(*) AS count
       FROM vacancy_tags vt
       JOIN tags t ON t.id = vt.tag_id
       JOIN vacancies v ON v.id = vt.vacancy_id
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${TAB_PREDICATE[tab]}
       GROUP BY t.id`,
      params,
    );
    return sortTags(rows.map((row) => ({ ...toTagRef(row), count: Number(row.count) })));
  }

  async function countUntaggedInTab(tab: VacancyTab, now: Date): Promise<number> {
    const params: SqlValue[] = [];
    if (tab === "new") params.push(new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString());
    const row = await first(
      `SELECT COUNT(*) AS count
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${TAB_PREDICATE[tab]}
         AND NOT EXISTS (SELECT 1 FROM vacancy_tags WHERE vacancy_id = v.id)`,
      params,
    );
    return Number(row?.count ?? 0);
  }

  async function getFacts(id: number): Promise<VacancyFacts | null> {
    const row = await first(
      `SELECT v.title, v.company, v.unp, COALESCE(s.status, 'none') AS status
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE v.id = ?`,
      [id],
    );
    if (row === undefined) return null;
    return {
      title: String(row.title),
      company: (row.company as string | null) ?? null,
      unp: (row.unp as string | null) ?? null,
      status: row.status as VacancyStatus,
    };
  }

  async function getFactsMany(ids: number[]): Promise<Map<number, VacancyFacts>> {
    const map = new Map<number, VacancyFacts>();
    for (const chunk of chunkRows(ids, 500)) {
      const marks = chunk.map(() => "?").join(", ");
      const rows = await all(
        `SELECT v.id, v.title, v.company, v.unp, COALESCE(s.status, 'none') AS status
         FROM vacancies v
         LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
         WHERE v.id IN (${marks})`,
        chunk,
      );
      for (const row of rows) {
        map.set(Number(row.id), {
          title: String(row.title),
          company: (row.company as string | null) ?? null,
          unp: (row.unp as string | null) ?? null,
          status: row.status as VacancyStatus,
        });
      }
    }
    return map;
  }

  async function setVacancyStatusMany(
    ids: number[],
    status: VacancyStatus,
    now: Date,
  ): Promise<void> {
    const stamp = now.toISOString();
    for (const chunk of chunkRows(ids, 500)) {
      const marks = chunk.map(() => "?").join(", ");
      await driver.run(
        `INSERT INTO vacancy_state (vacancy_id, status, note, updated_at)
         SELECT v.id, ?, NULL, ? FROM vacancies v WHERE v.id IN (${marks})
         ON CONFLICT(vacancy_id) DO UPDATE SET
           status = excluded.status,
           updated_at = excluded.updated_at`,
        [status, stamp, ...chunk],
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  async function getSetting(key: string): Promise<string | null> {
    const row = await first("SELECT value FROM settings WHERE key = ?", [key]);
    return row === undefined ? null : (row.value as string);
  }

  async function setSetting(key: string, value: string, now: Date): Promise<void> {
    await driver.run(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, now.toISOString()],
    );
  }

  // ---------------------------------------------------------------------------
  // Action log (undo chips)
  // ---------------------------------------------------------------------------

  const CHIP_COLUMNS = `id, action, vacancy_id, unp, title, company, prev_status, next_status, batch, tag_id, tag_json, created_at`;

  function toChip(row: SqlRow): ActionChip {
    return {
      id: Number(row.id),
      action: row.action as LoggedAction,
      title: row.title as string,
      company: (row.company as string | null) ?? null,
      prevStatus: (row.prev_status as VacancyStatus | null) ?? null,
      nextStatus: (row.next_status as VacancyStatus | null) ?? null,
      createdAt: row.created_at as string,
    };
  }

  async function recordAction(entry: NewAction, now: Date): Promise<void> {
    const created = now.toISOString();

    if (entry.action === "status") {
      const vacancy = await first("SELECT title, company FROM vacancies WHERE id = ?", [
        entry.vacancyId,
      ]);
      if (vacancy === undefined) throw new UnknownVacancyError(entry.vacancyId);
      await driver.run("DELETE FROM action_log WHERE vacancy_id = ?", [entry.vacancyId]);
      await driver.run(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status)
         VALUES (?, 'status', ?, NULL, ?, ?, ?, ?)`,
        [
          created,
          entry.vacancyId,
          vacancy.title as string,
          (vacancy.company as string | null) ?? null,
          entry.prev,
          entry.next,
        ],
      );
    } else if (entry.action === "status-batch") {
      const ids = entry.entries.map((item) => item.vacancyId);
      if (ids.length > 0) {
        const marks = ids.map(() => "?").join(", ");
        await driver.run(`DELETE FROM action_log WHERE vacancy_id IN (${marks})`, ids);
      }
      await driver.run(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status, batch)
         VALUES (?, 'status-batch', NULL, NULL, ?, NULL, NULL, ?, ?)`,
        [
          created,
          pluralVacancies(entry.entries.length),
          entry.status,
          JSON.stringify(entry.entries.map((item) => [item.vacancyId, item.prev])),
        ],
      );
    } else if (entry.action === "tag-delete") {
      await driver.run("DELETE FROM action_log WHERE tag_id = ?", [entry.tag.id]);
      await driver.run(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status, batch, tag_id, tag_json)
         VALUES (?, 'tag-delete', NULL, NULL, ?, NULL, NULL, NULL, NULL, ?, ?)`,
        [
          created,
          entry.tag.name,
          entry.tag.id,
          JSON.stringify({ ...entry.tag, vacancyIds: entry.vacancyIds }),
        ],
      );
    } else {
      await driver.run("DELETE FROM action_log WHERE unp = ?", [entry.unp]);
      await driver.run(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status)
         VALUES (?, ?, NULL, ?, ?, ?, NULL, NULL)`,
        [created, entry.action, entry.unp, entry.company ?? "", entry.company ?? null],
      );
    }

    await driver.run(
      `DELETE FROM action_log WHERE id NOT IN (
         SELECT id FROM action_log ORDER BY created_at DESC, id DESC LIMIT ${ACTION_LOG_LIMIT}
       )`,
    );
  }

  async function readRecentActions(limit = ACTION_LOG_LIMIT): Promise<ActionChip[]> {
    const rows = await all(
      `SELECT ${CHIP_COLUMNS}
       FROM action_log
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [Math.min(Math.max(limit, 0), ACTION_LOG_LIMIT)],
    );
    return rows.map(toChip);
  }

  async function getEntry(id: number): Promise<ActionLogEntry | null> {
    const row = await first(`SELECT ${CHIP_COLUMNS} FROM action_log WHERE id = ?`, [id]);
    if (row === undefined) return null;
    return {
      id: Number(row.id),
      action: row.action as LoggedAction,
      title: row.title as string,
      company: (row.company as string | null) ?? null,
      prevStatus: (row.prev_status as VacancyStatus | null) ?? null,
      nextStatus: (row.next_status as VacancyStatus | null) ?? null,
      createdAt: row.created_at as string,
      vacancyId: (row.vacancy_id as number | null) ?? null,
      unp: (row.unp as string | null) ?? null,
      batch: parseBatch(row.batch as string | null),
      tag: parseTagSnapshot(row.tag_json as string | null),
    };
  }

  async function removeAction(id: number): Promise<void> {
    await driver.run("DELETE FROM action_log WHERE id = ?", [id]);
  }

  // ---------------------------------------------------------------------------
  // Sync runs
  // ---------------------------------------------------------------------------

  const RUN_COLUMNS = `
    id, pid, started_at, heartbeat_at, finished_at, status, pages_total, pages_done,
    found, inserted, updated, archived, ocr_done, ocr_total, error
  `;

  function toSyncRun(row: SqlRow): SyncRun {
    return {
      id: Number(row.id),
      pid: row.pid === null || row.pid === undefined ? null : Number(row.pid),
      startedAt: row.started_at as string,
      heartbeatAt: row.heartbeat_at as string,
      finishedAt: (row.finished_at as string | null) ?? null,
      status: row.status as SyncRunStatus,
      pagesTotal: row.pages_total === null || row.pages_total === undefined ? null : Number(row.pages_total),
      pagesDone: Number(row.pages_done),
      found: Number(row.found),
      inserted: Number(row.inserted),
      updated: Number(row.updated),
      archived: Number(row.archived),
      ocrDone: Number(row.ocr_done),
      ocrTotal: Number(row.ocr_total),
      error: (row.error as string | null) ?? null,
    };
  }

  async function getCurrentSyncRun(): Promise<SyncRun | null> {
    const row = await first(
      `SELECT ${RUN_COLUMNS} FROM sync_runs WHERE status = 'running'
       ORDER BY started_at DESC, id DESC LIMIT 1`,
    );
    return row === undefined ? null : toSyncRun(row);
  }

  async function getLastSyncRun(): Promise<SyncRun | null> {
    const row = await first(
      `SELECT ${RUN_COLUMNS} FROM sync_runs ORDER BY started_at DESC, id DESC LIMIT 1`,
    );
    return row === undefined ? null : toSyncRun(row);
  }

  async function getLastCompletedSyncRun(): Promise<SyncRun | null> {
    const row = await first(
      `SELECT ${RUN_COLUMNS} FROM sync_runs WHERE status IN ('ok', 'partial')
       ORDER BY started_at DESC, id DESC LIMIT 1`,
    );
    return row === undefined ? null : toSyncRun(row);
  }

  async function startSyncRun(pid: number | null, now: Date): Promise<SyncRun> {
    const nowIso = now.toISOString();
    const current = await getCurrentSyncRun();
    if (current !== null) {
      const silentMinutes = (now.getTime() - Date.parse(current.heartbeatAt)) / 60000;
      if (silentMinutes < STALE_LOCK_MINUTES) throw new SyncLockedError(current.id);
      await driver.run(
        "UPDATE sync_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?",
        [
          nowIso,
          `stale lock taken over (no progress for ${Math.round(silentMinutes)} minutes, pid ${current.pid ?? "unknown"})`,
          current.id,
        ],
      );
    }
    const info = await driver.run(
      "INSERT INTO sync_runs (pid, started_at, heartbeat_at, status) VALUES (?, ?, ?, 'running')",
      [pid, nowIso, nowIso],
    );
    const created = await first(`SELECT ${RUN_COLUMNS} FROM sync_runs WHERE id = ?`, [
      info.lastId,
    ]);
    if (created === undefined) throw new Error("sync run row was not written");
    return toSyncRun(created);
  }

  const RUN_PATCH_COLUMNS: Record<keyof SyncRunPatch, string> = {
    pagesTotal: "pages_total",
    pagesDone: "pages_done",
    found: "found",
    inserted: "inserted",
    updated: "updated",
    archived: "archived",
    ocrDone: "ocr_done",
    ocrTotal: "ocr_total",
    error: "error",
  };

  async function updateSyncRun(id: number, patch: SyncRunPatch, now: Date): Promise<void> {
    const entries = Object.entries(patch).filter(([, value]) => value !== undefined) as [
      keyof SyncRunPatch,
      SqlValue,
    ][];
    const assignments = entries.map(([key]) => `${RUN_PATCH_COLUMNS[key]} = ?`);
    const values = entries.map(([, value]) => value);
    await driver.run(
      `UPDATE sync_runs SET ${[...assignments, "heartbeat_at = ?"].join(", ")} WHERE id = ?`,
      [...values, now.toISOString(), id],
    );
  }

  async function finishSyncRun(
    id: number,
    status: Exclude<SyncRunStatus, "running">,
    patch: SyncRunPatch | undefined,
    now: Date,
  ): Promise<void> {
    // Mirrors lib/sync-runs.ts: a finish patch updates the row with the live clock.
    if (patch !== undefined) await updateSyncRun(id, patch, new Date());
    await driver.run("UPDATE sync_runs SET status = ?, finished_at = ? WHERE id = ?", [
      status,
      now.toISOString(),
      id,
    ]);
  }

  // ---------------------------------------------------------------------------
  // OCR cache
  // ---------------------------------------------------------------------------

  async function readOcrCache(engineVersion: string): Promise<CachedOcrRow[]> {
    const rows = await all(
      "SELECT image_hash AS imageHash, kind, text FROM ocr_cache WHERE engine = ?",
      [engineVersion],
    );
    return rows.map((row) => ({
      imageHash: row.imageHash as string,
      kind: row.kind as CachedOcrRow["kind"],
      text: row.text as string,
    }));
  }

  async function findOcrCandidates(
    engineVersion: string,
    maxAttempts: number,
  ): Promise<OcrCandidate[]> {
    const rows = await all(
      `SELECT DISTINCT c.image_hash AS imageHash, c.kind AS kind
       FROM vacancy_contacts c
       LEFT JOIN ocr_cache k ON k.image_hash = c.image_hash AND k.engine = ?
       WHERE (k.image_hash IS NULL OR (k.valid = 0 AND k.attempts < ?))
         AND (c.value IS NULL OR c.value = '' OR c.valid = 0)
       ORDER BY c.image_hash`,
      [engineVersion, maxAttempts],
    );
    return rows.map((row) => ({
      imageHash: row.imageHash as string,
      kind: row.kind as OcrCandidate["kind"],
    }));
  }

  async function upsertOcrCache(entry: {
    imageHash: string;
    engine: string;
    kind: CachedOcrRow["kind"];
    text: string;
    valid: boolean;
    createdAt: string;
  }): Promise<void> {
    await driver.run(
      `INSERT INTO ocr_cache (image_hash, engine, kind, text, valid, attempts, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(image_hash, engine) DO UPDATE SET
         kind = excluded.kind,
         text = excluded.text,
         valid = excluded.valid,
         attempts = attempts + 1,
         created_at = excluded.created_at`,
      [
        entry.imageHash,
        entry.engine,
        entry.kind,
        entry.text,
        entry.valid ? 1 : 0,
        entry.createdAt,
      ],
    );
  }

  async function upsertOcrCaches(
    entries: Array<{
      imageHash: string;
      engine: string;
      kind: CachedOcrRow["kind"];
      text: string;
      valid: boolean;
      createdAt: string;
    }>,
  ): Promise<void> {
    if (entries.length === 0) return;
    for (const chunk of chunkRows(entries, 100)) {
      const params: SqlValue[] = [];
      for (const entry of chunk) {
        params.push(
          entry.imageHash,
          entry.engine,
          entry.kind,
          entry.text,
          entry.valid ? 1 : 0,
          entry.createdAt,
        );
      }
      const ocrRow = "(?, ?, ?, ?, ?, 1, ?)";
      await driver.run(
        `INSERT INTO ocr_cache (image_hash, engine, kind, text, valid, attempts, created_at)
         VALUES ${Array.from({ length: chunk.length }, () => ocrRow).join(", ")}
         ON CONFLICT(image_hash, engine) DO UPDATE SET
           kind = excluded.kind,
           text = excluded.text,
           valid = excluded.valid,
           attempts = attempts + 1,
           created_at = excluded.created_at`,
        params,
      );
    }
  }

  async function applyContactText(
    imageHash: string,
    value: string | null,
    valueRaw: string,
    valid: boolean,
  ): Promise<void> {
    const validFlag = valid ? 1 : 0;
    await driver.run(
      `UPDATE vacancy_contacts SET value = ?, value_raw = ?, valid = ?
       WHERE image_hash = ?
         AND (value IS NOT ? OR value_raw IS NOT ? OR valid IS NOT ?)`,
      [value, valueRaw, validFlag, imageHash, value, valueRaw, validFlag],
    );
  }

  async function applyContactTexts(updates: ContactTextUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const latest = new Map<string, ContactTextUpdate>();
    for (const update of updates) latest.set(update.imageHash, update);
    for (const chunk of chunkRows(Array.from(latest.values()), 200)) {
      const valueRows = chunk.map(() => "(?, ?, ?, ?)").join(", ");
      const params: SqlValue[] = [];
      for (const row of chunk) {
        params.push(row.imageHash, row.value, row.valueRaw, row.valid ? 1 : 0);
      }
      await driver.run(
        `WITH wanted(image_hash, value, value_raw, valid) AS (VALUES ${valueRows})
         UPDATE vacancy_contacts SET
           value = (SELECT w.value FROM wanted w WHERE w.image_hash = vacancy_contacts.image_hash),
           value_raw = (SELECT w.value_raw FROM wanted w WHERE w.image_hash = vacancy_contacts.image_hash),
           valid = (SELECT w.valid FROM wanted w WHERE w.image_hash = vacancy_contacts.image_hash)
         WHERE image_hash IN (SELECT image_hash FROM wanted)
           AND EXISTS (
             SELECT 1 FROM wanted w
             WHERE w.image_hash = vacancy_contacts.image_hash
               AND (vacancy_contacts.value IS NOT w.value
                 OR vacancy_contacts.value_raw IS NOT w.value_raw
                 OR vacancy_contacts.valid IS NOT w.valid)
           )`,
        params,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Repository assembly
  // ---------------------------------------------------------------------------

  function build(txScoped: boolean): Repositories {
    const run = <T>(work: () => T | Promise<T>): Promise<T> => {
      if (txScoped) return Promise.resolve().then(work);
      if (insideWork) {
        return Promise.reject(
          new Error("use the tx repositories passed to transaction work, not the outer ones"),
        );
      }
      return enqueue(work);
    };

    const repositories: Repositories = {
      vacancies: {
        upsert: (prepared, now) => run(() => writePreparedVacancy(prepared, now)),
        upsertMany: (prepared, now) => run(() => writePreparedVacancies(prepared, now)),
        archiveMissing: (runStartedAt, now) => run(() => archiveMissing(runStartedAt, now)),
        list: (tab, now, window) => run(() => listVacancies(tab, now, window)),
        count: (tab, now, search = null, filter) =>
          run(() => countVacancies(tab, now, search, filter)),
        hasAny: () => run(() => hasAnyVacancy()),
        get: (id, now) => run(() => getVacancy(id, now)),
        getFacts: (id) => run(() => getFacts(id)),
        getFactsMany: (ids) => run(() => getFactsMany(ids)),
        readContactImages: (imageHashes) => run(() => readContactImages(imageHashes)),
        countTagsInTab: (tab, now) => run(() => countTagsInTab(tab, now)),
        countUntaggedInTab: (tab, now) => run(() => countUntaggedInTab(tab, now)),
        resolveTagFilter: (rawTags, rawMode) => run(() => resolveTagFilter(rawTags, rawMode)),
      },
      state: {
        setVacancyState: (vacancyId, patch, now) =>
          run(() => setVacancyState(vacancyId, patch, now)),
        setVacancyStatusMany: (ids, status, now) =>
          run(() => setVacancyStatusMany(ids, status, now)),
        hideEmployer: (unp, company, now) => run(() => hideEmployer(unp, company, now)),
        unhideEmployer: (unp, now) => run(() => unhideEmployer(unp, now)),
        getHiddenEmployer: (unp) => run(() => getHiddenEmployer(unp)),
      },
      tags: {
        list: () => run(() => listTags()),
        get: (id) => run(() => getTag(id)),
        knownIds: () => run(() => knownTagIds()),
        create: (name, color, now) => run(() => createTag(name, color, now)),
        update: (id, name, color, now) => run(() => updateTag(id, name, color, now)),
        delete: (id, now) => run(() => deleteTag(id, now)),
        restore: (snapshot: TagSnapshot, now) => run(() => restoreTag(snapshot, now)),
        vacancyIdsFor: (tagId) => run(() => vacancyIdsForTag(tagId)),
        setVacancyTag: (vacancyId, tagId, attached, now) =>
          run(() => setVacancyTag(vacancyId, tagId, attached, now)),
      },
      settings: {
        get: (key) => run(() => getSetting(key)),
        set: (key, value, now) => run(() => setSetting(key, value, now)),
      },
      actions: {
        record: (entry, now) => run(() => recordAction(entry, now)),
        readRecent: (limit) => run(() => readRecentActions(limit)),
        getEntry: (id) => run(() => getEntry(id)),
        remove: (id) => run(() => removeAction(id)),
      },
      syncRuns: {
        start: (pid, now) => run(() => startSyncRun(pid, now)),
        update: (id, patch, now) => run(() => updateSyncRun(id, patch, now)),
        finish: (id, status, patch, now) => run(() => finishSyncRun(id, status, patch, now)),
        getCurrent: () => run(() => getCurrentSyncRun()),
        getLast: () => run(() => getLastSyncRun()),
        getLastCompleted: () => run(() => getLastCompletedSyncRun()),
      },
      ocr: {
        readCache: (engineVersion) => run(() => readOcrCache(engineVersion)),
        findCandidates: (engineVersion, maxAttempts) =>
          run(() => findOcrCandidates(engineVersion, maxAttempts)),
        upsertCache: (entry) => run(() => upsertOcrCache(entry)),
        upsertCaches: (entries) => run(() => upsertOcrCaches(entries)),
        applyContactText: (imageHash, value, valueRaw, valid) =>
          run(() => applyContactText(imageHash, value, valueRaw, valid)),
        applyContactTexts: (updates) => run(() => applyContactTexts(updates)),
      },
      deviceSync: {
        readInventory: () => run(() => deviceSyncRepo.readInventory()),
        buildOwnerPackage: (options) => run(() => deviceSyncRepo.buildOwnerPackage(options)),
        applyOwnerPackage: (pkg, now, options) =>
          run(() => deviceSyncRepo.applyOwnerPackage(pkg, now, options)),
        getImages: (hashes) => run(() => deviceSyncRepo.getImages(hashes)),
        applyImages: (images, now) => run(() => deviceSyncRepo.applyImages(images, now)),
        listDevices: () => run(() => deviceSyncRepo.listDevices()),
        saveDevice: (device) => run(() => deviceSyncRepo.saveDevice(device)),
        removeDevice: (id) => run(() => deviceSyncRepo.removeDevice(id)),
        touchDevice: (id, now) => run(() => deviceSyncRepo.touchDevice(id, now)),
      },
      transaction<T>(work: (tx: Repositories) => Promise<T>): Promise<T> {
        if (txScoped) {
          return Promise.reject(new Error("nested transactions are not supported"));
        }
        return enqueue(async () => {
          await driver.begin();
          try {
            const pending = (() => {
              insideWork = true;
              try {
                return Promise.resolve(work(txRepositories));
              } finally {
                insideWork = false;
              }
            })();
            const result = await pending;
            await driver.commit();
            return result;
          } catch (error) {
            try {
              await driver.rollback();
            } catch {
              // A failed rollback must not hide the original error.
            }
            throw error;
          }
        });
      },
    };

    return repositories;
  }

  const txRepositories = build(true);
  return build(false);
}
