import {
  STUB_HASH,
  activeTagAliases,
  decodeTagAlias,
  pickContact,
  pickHidden,
  pickLink,
  pickOcrCache,
  pickState,
  pickTag,
  pickVacancy,
  tagAliasGroup,
  type ApplySummary,
  type ContactImageRow,
  type ContactRow,
  type DeviceInfo,
  type HiddenRow,
  type LinkRow,
  type OcrCacheRow,
  type OwnerPackage,
  type StateRow,
  type StubVacancy,
  type SyncInventory,
  type TagAliasPair,
  type TagAliasRecord,
  type TagRow,
  type TombstoneEntity,
  type TombstoneRow,
  type VacancyRow,
} from "../../core/domain/device-sync";
import type { ContactKind } from "../../core/domain/ocr-validate";
import type { VacancyStatus } from "../../core/domain/models";
import type {
  BuildOwnerPackageOptions,
  DeviceSyncRepository,
  PairedDevice,
} from "../../core/ports/device-sync";
import { assemblePackage } from "../../core/use-cases/device-sync";
import { base64ToBytes, bytesOf, bytesToBase64 } from "./bytes";
import type { SqlDriver, SqlRow, SqlValue } from "./sql-driver";

function text(value: unknown): string {
  return String(value ?? "");
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

const VACANCY_COLUMNS = `external_id, url, title, description_html, description_text, salary_raw,
  contact_name, company, company_url, unp, city, published_raw, published_at, is_vip,
  first_seen_at, last_seen_at, removed_at, content_hash`;

function toVacancy(row: SqlRow): VacancyRow {
  return {
    externalId: text(row.external_id),
    url: text(row.url),
    title: text(row.title),
    descriptionHtml: text(row.description_html),
    descriptionText: text(row.description_text),
    salaryRaw: nullableText(row.salary_raw),
    contactName: nullableText(row.contact_name),
    company: nullableText(row.company),
    companyUrl: nullableText(row.company_url),
    unp: nullableText(row.unp),
    city: nullableText(row.city),
    publishedRaw: text(row.published_raw),
    publishedAt: text(row.published_at),
    isVip: Number(row.is_vip) === 1,
    firstSeenAt: text(row.first_seen_at),
    lastSeenAt: text(row.last_seen_at),
    removedAt: nullableText(row.removed_at),
    contentHash: text(row.content_hash),
  };
}

function toContact(row: SqlRow): ContactRow {
  return {
    externalId: text(row.external_id),
    kind: text(row.kind) as ContactKind,
    position: Number(row.position ?? 0),
    operator: nullableText(row.operator),
    imageHash: text(row.image_hash),
    value: nullableText(row.value),
    valueRaw: nullableText(row.value_raw),
    valid: Number(row.valid) === 1,
  };
}

function toOcr(row: SqlRow): OcrCacheRow {
  return {
    imageHash: text(row.image_hash),
    engine: text(row.engine),
    kind: text(row.kind) as ContactKind,
    text: text(row.text),
    valid: Number(row.valid) === 1,
    attempts: Number(row.attempts),
    createdAt: text(row.created_at),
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

function vacancyParams(row: VacancyRow): SqlValue[] {
  return [
    row.externalId,
    row.url,
    row.title,
    row.descriptionHtml,
    row.descriptionText,
    row.salaryRaw,
    row.contactName,
    row.company,
    row.companyUrl,
    row.unp,
    row.city,
    row.publishedRaw,
    row.publishedAt,
    row.isVip ? 1 : 0,
    row.firstSeenAt,
    row.lastSeenAt,
    row.removedAt,
    row.contentHash,
  ];
}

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

const VACANCY_UPSERT_SET = `url = excluded.url, title = excluded.title,
  description_html = excluded.description_html, description_text = excluded.description_text,
  salary_raw = excluded.salary_raw, contact_name = excluded.contact_name,
  company = excluded.company, company_url = excluded.company_url, unp = excluded.unp,
  city = excluded.city, published_raw = excluded.published_raw, published_at = excluded.published_at,
  is_vip = excluded.is_vip, first_seen_at = excluded.first_seen_at, last_seen_at = excluded.last_seen_at,
  removed_at = excluded.removed_at, content_hash = excluded.content_hash`;

/**
 * The Android face of device sync: the same SQL and the same merge rules as
 * `adapters/desktop/device-sync.ts`, written against the async `SqlDriver`.
 */
export function createCapacitorDeviceSyncRepository(driver: SqlDriver): DeviceSyncRepository {
  const all = (sql: string, params: SqlValue[] = []): Promise<SqlRow[]> => driver.query(sql, params);

  async function first(sql: string, params: SqlValue[] = []): Promise<SqlRow | undefined> {
    const rows = await driver.query(sql, params);
    return rows[0];
  }

  async function getTombstone(entity: TombstoneEntity, key: string): Promise<TombstoneRow | null> {
    const row = await first(
      "SELECT deleted_at FROM sync_tombstones WHERE entity = ? AND key = ?",
      [entity, key],
    );
    return row === undefined ? null : { entity, key, deletedAt: text(row.deleted_at) };
  }

  async function recordTombstone(row: TombstoneRow): Promise<void> {
    await driver.run(
      `INSERT INTO sync_tombstones (entity, key, deleted_at) VALUES (?, ?, ?)
       ON CONFLICT(entity, key) DO UPDATE SET deleted_at = excluded.deleted_at
       WHERE excluded.deleted_at > sync_tombstones.deleted_at`,
      [row.entity, row.key, row.deletedAt],
    );
  }

  async function aliasPairs(): Promise<TagAliasPair[]> {
    const rows = await all(
      `SELECT entity, key, deleted_at FROM sync_tombstones
       WHERE entity IN ('tag-alias', 'tag-alias-break') ORDER BY deleted_at, key`,
    );
    const aliases: TagAliasRecord[] = [];
    const breaks: TagAliasRecord[] = [];
    for (const row of rows) {
      const pair = decodeTagAlias(text(row.key));
      if (pair === null) continue;
      const record = { ...pair, at: text(row.deleted_at) };
      if (text(row.entity) === "tag-alias") aliases.push(record);
      else breaks.push(record);
    }
    return activeTagAliases(aliases, breaks);
  }

  async function getTagTombstone(nameKey: string): Promise<TombstoneRow | null> {
    let newest: TombstoneRow | null = null;
    for (const name of tagAliasGroup(nameKey, await aliasPairs())) {
      const tomb = await getTombstone("tag", name);
      if (tomb !== null && (newest === null || tomb.deletedAt > newest.deletedAt)) newest = tomb;
    }
    return newest;
  }

  async function getLinkTombstone(
    externalId: string,
    nameKey: string,
  ): Promise<TombstoneRow | null> {
    let newest: TombstoneRow | null = null;
    for (const name of tagAliasGroup(nameKey, await aliasPairs())) {
      const tomb = await getTombstone("vacancy-tag", `${externalId}:${name}`);
      if (tomb !== null && (newest === null || tomb.deletedAt > newest.deletedAt)) newest = tomb;
    }
    return newest;
  }

  async function deleteLinkIfOlder(
    tomb: TombstoneRow,
    externalId: string,
    nameKey: string,
  ): Promise<void> {
    const vacancy = await first("SELECT id FROM vacancies WHERE external_id = ?", [externalId]);
    const tag = await first("SELECT id FROM tags WHERE name_key = ?", [nameKey]);
    if (vacancy === undefined || tag === undefined) return;
    const link = await first(
      "SELECT created_at FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?",
      [Number(vacancy.id), Number(tag.id)],
    );
    if (link !== undefined && tomb.deletedAt > text(link.created_at)) {
      await driver.run("DELETE FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?", [
        Number(vacancy.id),
        Number(tag.id),
      ]);
    }
  }

  async function applyTombstone(row: TombstoneRow): Promise<void> {
    if (row.entity === "tag-alias" || row.entity === "tag-alias-break") {
      await recordTombstone(row);
      return;
    }
    await recordTombstone(row);
    const tomb = await getTombstone(row.entity, row.key);
    if (tomb === null) return;
    if (row.entity === "employer") {
      const local = await first("SELECT created_at FROM employer_hidden WHERE unp = ?", [row.key]);
      if (local !== undefined && tomb.deletedAt > text(local.created_at)) {
        await driver.run("DELETE FROM employer_hidden WHERE unp = ?", [row.key]);
      }
      return;
    }
    if (row.entity === "tag") {
      for (const name of tagAliasGroup(row.key, await aliasPairs())) {
        if (name !== row.key) {
          await recordTombstone({ entity: "tag", key: name, deletedAt: tomb.deletedAt });
        }
        const local = await first("SELECT updated_at FROM tags WHERE name_key = ?", [name]);
        if (local !== undefined && tomb.deletedAt > text(local.updated_at)) {
          await driver.run("DELETE FROM tags WHERE name_key = ?", [name]);
        }
      }
      return;
    }
    const sep = row.key.indexOf(":");
    if (sep < 0) return;
    const externalId = row.key.slice(0, sep);
    const nameKey = row.key.slice(sep + 1);
    for (const name of tagAliasGroup(nameKey, await aliasPairs())) {
      const full = `${externalId}:${name}`;
      if (full !== row.key) {
        await recordTombstone({ entity: "vacancy-tag", key: full, deletedAt: tomb.deletedAt });
      }
      await deleteLinkIfOlder(tomb, externalId, name);
    }
  }

  return {
    async readInventory(): Promise<SyncInventory> {
      const vacancies = await all(
        "SELECT external_id, last_seen_at, content_hash, removed_at FROM vacancies ORDER BY external_id",
      );
      const images = (await all("SELECT image_hash FROM contact_images ORDER BY image_hash")).map(
        (row) => text(row.image_hash),
      );
      const ocr = (
        await all(
          "SELECT image_hash, engine, valid, attempts FROM ocr_cache ORDER BY image_hash, engine",
        )
      ).map((row) => ({
        imageHash: text(row.image_hash),
        engine: text(row.engine),
        valid: Number(row.valid) === 1,
        attempts: Number(row.attempts),
      }));
      const latest = await first(
        `SELECT MAX(ts) AS ts FROM (
           SELECT MAX(updated_at) AS ts FROM vacancy_state
           UNION ALL SELECT MAX(created_at) FROM employer_hidden
           UNION ALL SELECT MAX(updated_at) FROM tags
           UNION ALL SELECT MAX(created_at) FROM vacancy_tags
           UNION ALL SELECT MAX(deleted_at) FROM sync_tombstones
         )`,
      );
      return {
        vacancies: vacancies.map((row) => ({
          externalId: text(row.external_id),
          lastSeenAt: text(row.last_seen_at),
          contentHash: text(row.content_hash),
          removedAt: nullableText(row.removed_at),
        })),
        images,
        ocr,
        ownerUpdatedAt: latest === undefined ? null : nullableText(latest.ts),
      };
    },

    async buildOwnerPackage({
      device,
      onlyStubs,
      vacancyIds = [],
      ocrKeys = [],
      full = false,
      now,
    }: BuildOwnerPackageOptions): Promise<OwnerPackage> {
      const stateRows = await all(
        `SELECT v.external_id, s.status, s.note, s.updated_at
         FROM vacancy_state s JOIN vacancies v ON v.id = s.vacancy_id
         ORDER BY v.external_id`,
      );
      const state: StateRow[] = stateRows.map((row) => ({
        externalId: text(row.external_id),
        status: text(row.status) as VacancyStatus,
        note: nullableText(row.note),
        updatedAt: text(row.updated_at),
      }));

      const hiddenRows = await all(
        "SELECT unp, company, created_at FROM employer_hidden ORDER BY unp",
      );
      const hidden: HiddenRow[] = hiddenRows.map((row) => ({
        unp: text(row.unp),
        company: nullableText(row.company),
        createdAt: text(row.created_at),
      }));

      const tagRows = await all(
        "SELECT name, name_key, color, created_at, updated_at FROM tags ORDER BY name_key",
      );
      const tags: TagRow[] = tagRows.map((row) => ({
        name: text(row.name),
        nameKey: text(row.name_key),
        color: text(row.color),
        createdAt: text(row.created_at),
        updatedAt: text(row.updated_at),
      }));

      const linkRows = await all(
        `SELECT v.external_id, t.name_key AS tag_name_key, vt.created_at
         FROM vacancy_tags vt
         JOIN vacancies v ON v.id = vt.vacancy_id
         JOIN tags t ON t.id = vt.tag_id
         ORDER BY v.external_id, t.name_key`,
      );
      const links: LinkRow[] = linkRows.map((row) => ({
        externalId: text(row.external_id),
        tagNameKey: text(row.tag_name_key),
        createdAt: text(row.created_at),
      }));

      const tombstoneRows = await all(
        "SELECT entity, key, deleted_at FROM sync_tombstones ORDER BY entity, key",
      );
      const tombstones: TombstoneRow[] = tombstoneRows.map((row) => ({
        entity: text(row.entity) as TombstoneEntity,
        key: text(row.key),
        deletedAt: text(row.deleted_at),
      }));

      const realWanted = full
        ? (
            await all(
              "SELECT external_id FROM vacancies WHERE content_hash != ? ORDER BY external_id",
              [STUB_HASH],
            )
          ).map((row) => text(row.external_id))
        : [...new Set(vacancyIds)].sort();
      const vacancies: VacancyRow[] = [];
      for (let index = 0; index < realWanted.length; index += 500) {
        const chunk = realWanted.slice(index, index + 500);
        const placeholders = chunk.map(() => "?").join(", ");
        const rows = await all(
          `SELECT ${VACANCY_COLUMNS} FROM vacancies
           WHERE external_id IN (${placeholders}) AND content_hash != ?
           ORDER BY external_id`,
          [...chunk, STUB_HASH],
        );
        for (const row of rows) vacancies.push(toVacancy(row));
      }

      const toStub = (row: SqlRow): StubVacancy => ({
        externalId: text(row.external_id),
        url: text(row.url),
        title: text(row.title),
        company: nullableText(row.company),
        unp: nullableText(row.unp),
        salaryRaw: nullableText(row.salary_raw),
        city: nullableText(row.city),
        publishedRaw: text(row.published_raw),
        publishedAt: text(row.published_at),
        firstSeenAt: text(row.first_seen_at),
        lastSeenAt: text(row.last_seen_at),
      });

      const stubs: StubVacancy[] = [];
      if (full) {
        const rows = await all(
          `SELECT external_id, url, title, company, unp, salary_raw, city, published_raw,
                  published_at, first_seen_at, last_seen_at
           FROM vacancies WHERE content_hash = ? ORDER BY external_id`,
          [STUB_HASH],
        );
        for (const row of rows) stubs.push(toStub(row));
      } else {
        const referenced = new Set<string>();
        for (const row of state) referenced.add(row.externalId);
        for (const row of links) referenced.add(row.externalId);
        const sent = new Set(vacancies.map((row) => row.externalId));
        const wanted = [...new Set(onlyStubs)].filter(
          (externalId) => referenced.has(externalId) && !sent.has(externalId),
        );
        for (let index = 0; index < wanted.length; index += 500) {
          const chunk = wanted.slice(index, index + 500);
          const placeholders = chunk.map(() => "?").join(", ");
          const rows = await all(
            `SELECT external_id, url, title, company, unp, salary_raw, city, published_raw,
                    published_at, first_seen_at, last_seen_at
             FROM vacancies WHERE external_id IN (${placeholders}) ORDER BY external_id`,
            chunk,
          );
          for (const row of rows) stubs.push(toStub(row));
        }
      }

      const contacts: ContactRow[] = [];
      if (full) {
        const rows = await all(
          `SELECT v.external_id, c.kind, c.position, c.operator, c.image_hash, c.value,
                  c.value_raw, c.valid
           FROM vacancy_contacts c JOIN vacancies v ON v.id = c.vacancy_id
           ORDER BY v.external_id, c.position, c.image_hash`,
        );
        for (const row of rows) contacts.push(toContact(row));
      } else if (realWanted.length > 0) {
        for (let index = 0; index < realWanted.length; index += 500) {
          const chunk = realWanted.slice(index, index + 500);
          const placeholders = chunk.map(() => "?").join(", ");
          const rows = await all(
            `SELECT v.external_id, c.kind, c.position, c.operator, c.image_hash, c.value,
                    c.value_raw, c.valid
             FROM vacancy_contacts c JOIN vacancies v ON v.id = c.vacancy_id
             WHERE v.external_id IN (${placeholders})
             ORDER BY v.external_id, c.position, c.image_hash`,
            chunk,
          );
          for (const row of rows) contacts.push(toContact(row));
        }
      }

      const ocrCache: OcrCacheRow[] = [];
      if (full) {
        const rows = await all(
          `SELECT image_hash, engine, kind, text, valid, attempts, created_at
           FROM ocr_cache ORDER BY image_hash, engine`,
        );
        for (const row of rows) ocrCache.push(toOcr(row));
      } else if (ocrKeys.length > 0) {
        const wanted = new Set(ocrKeys.map((key) => `${key.imageHash}\u0000${key.engine}`));
        const rows = await all(
          `SELECT image_hash, engine, kind, text, valid, attempts, created_at
           FROM ocr_cache ORDER BY image_hash, engine`,
        );
        for (const row of rows) {
          if (wanted.has(`${text(row.image_hash)}\u0000${text(row.engine)}`)) {
            ocrCache.push(toOcr(row));
          }
        }
      }

      return assemblePackage(
        device,
        { stubs, vacancies, contacts, ocrCache, state, hidden, tags, links, tombstones },
        now,
      );
    },

    async applyOwnerPackage(
      pkg: OwnerPackage,
      now: Date,
      options?: { replace?: boolean },
    ): Promise<ApplySummary> {
      void now;
      await driver.begin();
      try {
        const summary = emptySummary();

        if (options?.replace === true) {
          await driver.exec(`
            DELETE FROM action_log;
            DELETE FROM vacancy_state;
            DELETE FROM employer_hidden;
            DELETE FROM vacancy_tags;
            DELETE FROM tags;
            DELETE FROM sync_tombstones;
            DELETE FROM vacancy_contacts;
            DELETE FROM vacancies;
            DELETE FROM contact_images;
            DELETE FROM ocr_cache;
          `);
        }

        // Every table is read once, merged in memory with the shared rules,
        // and the changed rows go back in a few multi-row statements.
        const existingVacancyRows = await all(`SELECT ${VACANCY_COLUMNS} FROM vacancies`);
        const vacancyByExternal = new Map<string, VacancyRow>();
        for (const row of existingVacancyRows) {
          const vacancy = toVacancy(row);
          vacancyByExternal.set(vacancy.externalId, vacancy);
        }
        const vacancyWrites = new Map<string, VacancyRow>();
        for (const remote of pkg.vacancies) {
          const local = vacancyByExternal.get(remote.externalId) ?? null;
          const picked = pickVacancy(local, remote);
          if (local === null) {
            vacancyWrites.set(remote.externalId, picked);
            vacancyByExternal.set(remote.externalId, picked);
            summary.vacancies += 1;
          } else if (picked !== local) {
            vacancyWrites.set(remote.externalId, picked);
            vacancyByExternal.set(remote.externalId, picked);
            summary.vacancies += 1;
          }
        }
        for (const chunk of chunkRows(Array.from(vacancyWrites.values()), 40)) {
          const params: SqlValue[] = [];
          for (const row of chunk) params.push(...vacancyParams(row));
          await driver.run(
            `INSERT INTO vacancies (${VACANCY_COLUMNS})
             VALUES ${rowPlaceholders(chunk.length, 18)}
             ON CONFLICT(external_id) DO UPDATE SET ${VACANCY_UPSERT_SET}`,
            params,
          );
        }

        const readVacancyIds = async (): Promise<Map<string, { id: number; isStub: boolean }>> => {
          const map = new Map<string, { id: number; isStub: boolean }>();
          const rows = await all("SELECT id, external_id, content_hash FROM vacancies");
          for (const row of rows) {
            map.set(text(row.external_id), {
              id: Number(row.id),
              isStub: text(row.content_hash) === STUB_HASH,
            });
          }
          return map;
        };
        let vacancyIds = await readVacancyIds();

        const stubWrites: StubVacancy[] = [];
        const stubSeen = new Set<string>();
        for (const stub of pkg.stubs) {
          if (vacancyIds.has(stub.externalId) || stubSeen.has(stub.externalId)) continue;
          stubSeen.add(stub.externalId);
          stubWrites.push(stub);
        }
        if (stubWrites.length > 0) {
          let insertedStubs = 0;
          for (const chunk of chunkRows(stubWrites, 40)) {
            const params: SqlValue[] = [];
            for (const stub of chunk) {
              params.push(
                stub.externalId,
                stub.url,
                stub.title,
                "",
                "",
                stub.salaryRaw,
                null,
                stub.company,
                null,
                stub.unp,
                stub.city,
                stub.publishedRaw,
                stub.publishedAt,
                0,
                stub.firstSeenAt,
                stub.lastSeenAt,
                null,
                STUB_HASH,
              );
            }
            const info = await driver.run(
              `INSERT OR IGNORE INTO vacancies (${VACANCY_COLUMNS})
               VALUES ${rowPlaceholders(chunk.length, 18)}`,
              params,
            );
            insertedStubs += info.changes;
          }
          summary.stubs += insertedStubs;
          if (insertedStubs > 0) vacancyIds = await readVacancyIds();
        }

        interface StoredContact {
          position: number;
          operator: string | null;
          value: string | null;
          valueRaw: string | null;
          valid: boolean;
        }
        const contactRows = await all(
          `SELECT vacancy_id, kind, image_hash, position, operator, value, value_raw, valid
           FROM vacancy_contacts`,
        );
        const contactsByKey = new Map<string, StoredContact>();
        for (const row of contactRows) {
          contactsByKey.set(
            `${Number(row.vacancy_id)}\u0000${text(row.kind)}\u0000${text(row.image_hash)}`,
            {
              position: Number(row.position),
              operator: nullableText(row.operator),
              value: nullableText(row.value),
              valueRaw: nullableText(row.value_raw),
              valid: Number(row.valid) === 1,
            },
          );
        }
        const contactWrites = new Map<string, { vacancyId: number; row: ContactRow }>();
        for (const remote of pkg.contacts) {
          const vacancy = vacancyIds.get(remote.externalId);
          if (vacancy === undefined) continue;
          const key = `${vacancy.id}\u0000${remote.kind}\u0000${remote.imageHash}`;
          const stored = contactsByKey.get(key) ?? null;
          const localRow: ContactRow | null =
            stored === null
              ? null
              : {
                  externalId: remote.externalId,
                  kind: remote.kind,
                  position: stored.position,
                  operator: stored.operator,
                  imageHash: remote.imageHash,
                  value: stored.value,
                  valueRaw: stored.valueRaw,
                  valid: stored.valid,
                };
          const picked = pickContact(localRow, remote);
          if (localRow === null) {
            contactWrites.set(key, { vacancyId: vacancy.id, row: picked });
            contactsByKey.set(key, {
              position: picked.position,
              operator: picked.operator,
              value: picked.value,
              valueRaw: picked.valueRaw,
              valid: picked.valid,
            });
            summary.contacts += 1;
          } else if (picked !== localRow) {
            contactWrites.set(key, { vacancyId: vacancy.id, row: picked });
            contactsByKey.set(key, {
              position: picked.position,
              operator: picked.operator,
              value: picked.value,
              valueRaw: picked.valueRaw,
              valid: picked.valid,
            });
            summary.contacts += 1;
          }
        }
        for (const chunk of chunkRows(Array.from(contactWrites.values()), 100)) {
          const params: SqlValue[] = [];
          for (const { vacancyId, row } of chunk) {
            params.push(
              vacancyId,
              row.kind,
              row.position,
              row.operator,
              row.imageHash,
              row.value,
              row.valueRaw,
              row.valid ? 1 : 0,
            );
          }
          await driver.run(
            `INSERT INTO vacancy_contacts
               (vacancy_id, kind, position, operator, image_hash, value, value_raw, valid)
             VALUES ${rowPlaceholders(chunk.length, 8)}
             ON CONFLICT(vacancy_id, kind, image_hash) DO UPDATE SET
               position = excluded.position,
               operator = excluded.operator,
               value = excluded.value,
               value_raw = excluded.value_raw,
               valid = excluded.valid`,
            params,
          );
        }

        const ocrRows = await all(
          `SELECT image_hash, engine, kind, text, valid, attempts, created_at FROM ocr_cache`,
        );
        const ocrByKey = new Map<string, OcrCacheRow>();
        for (const row of ocrRows) {
          const entry = toOcr(row);
          ocrByKey.set(`${entry.imageHash}\u0000${entry.engine}`, entry);
        }
        const ocrWrites = new Map<string, OcrCacheRow>();
        for (const remote of pkg.ocrCache) {
          const key = `${remote.imageHash}\u0000${remote.engine}`;
          const localRow = ocrByKey.get(key) ?? null;
          const picked = pickOcrCache(localRow, remote);
          if (localRow === null) {
            ocrWrites.set(key, picked);
            ocrByKey.set(key, picked);
            summary.ocr += 1;
          } else if (picked !== localRow) {
            ocrWrites.set(key, picked);
            ocrByKey.set(key, picked);
            summary.ocr += 1;
          }
        }
        for (const chunk of chunkRows(Array.from(ocrWrites.values()), 100)) {
          const params: SqlValue[] = [];
          for (const row of chunk) {
            params.push(
              row.imageHash,
              row.engine,
              row.kind,
              row.text,
              row.valid ? 1 : 0,
              row.attempts,
              row.createdAt,
            );
          }
          await driver.run(
            `INSERT INTO ocr_cache (image_hash, engine, kind, text, valid, attempts, created_at)
             VALUES ${rowPlaceholders(chunk.length, 7)}
             ON CONFLICT(image_hash, engine) DO UPDATE SET
               kind = excluded.kind,
               text = excluded.text,
               valid = excluded.valid,
               attempts = excluded.attempts,
               created_at = excluded.created_at`,
            params,
          );
        }

        const isAlias = (entity: TombstoneRow["entity"]): boolean =>
          entity === "tag-alias" || entity === "tag-alias-break";
        for (const tombstone of pkg.tombstones) {
          if (isAlias(tombstone.entity)) await applyTombstone(tombstone);
        }
        for (const tombstone of pkg.tombstones) {
          if (!isAlias(tombstone.entity)) await applyTombstone(tombstone);
        }

        const finalTombstoneRows = await all(
          "SELECT entity, key, deleted_at FROM sync_tombstones",
        );
        const tombstoneByKey = new Map<string, TombstoneRow>();
        const aliasRecords: TagAliasRecord[] = [];
        const breakRecords: TagAliasRecord[] = [];
        for (const row of finalTombstoneRows) {
          const entry: TombstoneRow = {
            entity: text(row.entity) as TombstoneEntity,
            key: text(row.key),
            deletedAt: text(row.deleted_at),
          };
          tombstoneByKey.set(`${entry.entity}\u0000${entry.key}`, entry);
          if (isAlias(entry.entity)) {
            const pair = decodeTagAlias(entry.key);
            if (pair !== null) {
              const record = { ...pair, at: entry.deletedAt };
              if (entry.entity === "tag-alias") aliasRecords.push(record);
              else breakRecords.push(record);
            }
          }
        }
        const activeAliases = activeTagAliases(aliasRecords, breakRecords);
        const tombstoneOf = (entity: TombstoneEntity, key: string): TombstoneRow | null =>
          tombstoneByKey.get(`${entity}\u0000${key}`) ?? null;
        const tagTombstoneOf = (nameKey: string): TombstoneRow | null => {
          let newest: TombstoneRow | null = null;
          for (const name of tagAliasGroup(nameKey, activeAliases)) {
            const tomb = tombstoneOf("tag", name);
            if (tomb !== null && (newest === null || tomb.deletedAt > newest.deletedAt)) {
              newest = tomb;
            }
          }
          return newest;
        };
        const linkTombstoneOf = (externalId: string, nameKey: string): TombstoneRow | null => {
          let newest: TombstoneRow | null = null;
          for (const name of tagAliasGroup(nameKey, activeAliases)) {
            const tomb = tombstoneOf("vacancy-tag", `${externalId}:${name}`);
            if (tomb !== null && (newest === null || tomb.deletedAt > newest.deletedAt)) {
              newest = tomb;
            }
          }
          return newest;
        };

        const existingStateRows = await all(
          `SELECT v.external_id, s.status, s.note, s.updated_at
           FROM vacancy_state s JOIN vacancies v ON v.id = s.vacancy_id`,
        );
        const stateByExternal = new Map<string, StateRow>();
        for (const row of existingStateRows) {
          stateByExternal.set(text(row.external_id), {
            externalId: text(row.external_id),
            status: text(row.status) as VacancyStatus,
            note: nullableText(row.note),
            updatedAt: text(row.updated_at),
          });
        }
        const stateWrites = new Map<number, StateRow>();
        for (const remote of pkg.state) {
          const vacancy = vacancyIds.get(remote.externalId);
          if (vacancy === undefined) {
            summary.dropped += 1;
            continue;
          }
          const localRow = stateByExternal.get(remote.externalId) ?? null;
          const picked = pickState(localRow, remote);
          if (localRow === null) {
            stateWrites.set(vacancy.id, picked);
            stateByExternal.set(remote.externalId, picked);
            summary.state += 1;
          } else if (picked.updatedAt !== localRow.updatedAt) {
            stateWrites.set(vacancy.id, picked);
            stateByExternal.set(remote.externalId, picked);
            summary.state += 1;
          }
        }
        for (const chunk of chunkRows(
          Array.from(stateWrites.entries(), ([vacancyId, row]) => ({ vacancyId, row })),
          100,
        )) {
          const params: SqlValue[] = [];
          for (const { vacancyId, row } of chunk) {
            params.push(vacancyId, row.status, row.note, row.updatedAt);
          }
          await driver.run(
            `INSERT INTO vacancy_state (vacancy_id, status, note, updated_at)
             VALUES ${rowPlaceholders(chunk.length, 4)}
             ON CONFLICT(vacancy_id) DO UPDATE SET
               status = excluded.status,
               note = excluded.note,
               updated_at = excluded.updated_at`,
            params,
          );
        }

        const existingHiddenRows = await all(
          "SELECT unp, company, created_at FROM employer_hidden",
        );
        const hiddenByUnp = new Map<string, HiddenRow>();
        for (const row of existingHiddenRows) {
          hiddenByUnp.set(text(row.unp), {
            unp: text(row.unp),
            company: nullableText(row.company),
            createdAt: text(row.created_at),
          });
        }
        const hiddenOps = new Map<string, HiddenRow | null>();
        for (const remote of pkg.hidden) {
          const local = hiddenByUnp.get(remote.unp) ?? null;
          const picked = pickHidden(local, remote, tombstoneOf("employer", remote.unp));
          if (picked === null) {
            if (local !== null) {
              hiddenOps.set(remote.unp, null);
              hiddenByUnp.delete(remote.unp);
            }
            continue;
          }
          if (local === null) {
            hiddenOps.set(remote.unp, picked);
            hiddenByUnp.set(remote.unp, picked);
            summary.hidden += 1;
          } else if (remote.createdAt > local.createdAt) {
            hiddenOps.set(remote.unp, picked);
            hiddenByUnp.set(remote.unp, picked);
            summary.hidden += 1;
          }
        }
        const hiddenDeletes = Array.from(hiddenOps.entries())
          .filter((entry) => entry[1] === null)
          .map((entry) => entry[0]);
        for (const chunk of chunkRows(hiddenDeletes, 500)) {
          await driver.run(
            `DELETE FROM employer_hidden
             WHERE unp IN (${Array.from({ length: chunk.length }, () => "?").join(", ")})`,
            chunk,
          );
        }
        for (const chunk of chunkRows(
          Array.from(hiddenOps.values()).filter((row): row is HiddenRow => row !== null),
          100,
        )) {
          const params: SqlValue[] = [];
          for (const row of chunk) params.push(row.unp, row.company, row.createdAt);
          await driver.run(
            `INSERT INTO employer_hidden (unp, company, created_at)
             VALUES ${rowPlaceholders(chunk.length, 3)}
             ON CONFLICT(unp) DO UPDATE SET
               company = excluded.company,
               created_at = excluded.created_at`,
            params,
          );
        }

        const existingTagRows = await all(
          "SELECT id, name, name_key, color, created_at, updated_at FROM tags",
        );
        const tagsByKey = new Map<string, TagRow>();
        for (const row of existingTagRows) {
          tagsByKey.set(text(row.name_key), {
            name: text(row.name),
            nameKey: text(row.name_key),
            color: text(row.color),
            createdAt: text(row.created_at),
            updatedAt: text(row.updated_at),
          });
        }
        const tagOps = new Map<string, TagRow | null>();
        for (const remote of pkg.tags) {
          const local = tagsByKey.get(remote.nameKey) ?? null;
          const picked = pickTag(local, remote, tagTombstoneOf(remote.nameKey));
          if (picked === null) {
            if (local !== null) {
              tagOps.set(remote.nameKey, null);
              tagsByKey.delete(remote.nameKey);
            }
            continue;
          }
          if (local === null) {
            tagOps.set(remote.nameKey, picked);
            tagsByKey.set(remote.nameKey, picked);
            summary.tags += 1;
          } else if (remote.updatedAt > local.updatedAt) {
            tagOps.set(remote.nameKey, picked);
            tagsByKey.set(remote.nameKey, picked);
            summary.tags += 1;
          }
        }
        const tagDeletes = Array.from(tagOps.entries())
          .filter((entry) => entry[1] === null)
          .map((entry) => entry[0]);
        for (const chunk of chunkRows(tagDeletes, 500)) {
          await driver.run(
            `DELETE FROM tags WHERE name_key IN (${Array.from({ length: chunk.length }, () => "?").join(", ")})`,
            chunk,
          );
        }
        for (const chunk of chunkRows(
          Array.from(tagOps.values()).filter((row): row is TagRow => row !== null),
          100,
        )) {
          const params: SqlValue[] = [];
          for (const row of chunk) {
            params.push(row.name, row.nameKey, row.color, row.createdAt, row.updatedAt);
          }
          await driver.run(
            `INSERT INTO tags (name, name_key, color, created_at, updated_at)
             VALUES ${rowPlaceholders(chunk.length, 5)}
             ON CONFLICT(name_key) DO UPDATE SET
               name = excluded.name,
               color = excluded.color,
               updated_at = excluded.updated_at`,
            params,
          );
        }

        if (pkg.links.length > 0) {
          const tagIdByKey = new Map<string, number>();
          const tagIdRows = await all("SELECT id, name_key FROM tags");
          for (const row of tagIdRows) tagIdByKey.set(text(row.name_key), Number(row.id));

          const existingLinkRows = await all(
            "SELECT vacancy_id, tag_id, created_at FROM vacancy_tags",
          );
          const linksByKey = new Map<string, string>();
          for (const row of existingLinkRows) {
            linksByKey.set(
              `${Number(row.vacancy_id)}\u0000${Number(row.tag_id)}`,
              text(row.created_at),
            );
          }
          const linkOps = new Map<
            string,
            { vacancyId: number; tagId: number; row: LinkRow | null }
          >();
          for (const remote of pkg.links) {
            const vacancy = vacancyIds.get(remote.externalId);
            if (vacancy === undefined) continue;
            const tagId = tagIdByKey.get(remote.tagNameKey);
            if (tagId === undefined) continue;
            const key = `${vacancy.id}\u0000${tagId}`;
            const stored = linksByKey.get(key) ?? null;
            const localRow: LinkRow | null =
              stored === null
                ? null
                : {
                    externalId: remote.externalId,
                    tagNameKey: remote.tagNameKey,
                    createdAt: stored,
                  };
            const picked = pickLink(
              localRow,
              remote,
              linkTombstoneOf(remote.externalId, remote.tagNameKey),
            );
            if (picked === null) {
              if (localRow !== null) {
                linkOps.set(key, { vacancyId: vacancy.id, tagId, row: null });
                linksByKey.delete(key);
              }
              continue;
            }
            if (localRow === null) {
              linkOps.set(key, { vacancyId: vacancy.id, tagId, row: picked });
              linksByKey.set(key, picked.createdAt);
              summary.links += 1;
            } else if (remote.createdAt > localRow.createdAt) {
              linkOps.set(key, { vacancyId: vacancy.id, tagId, row: picked });
              linksByKey.set(key, picked.createdAt);
              summary.links += 1;
            }
          }
          const linkDeletes = Array.from(linkOps.values())
            .filter((entry) => entry.row === null)
            .map((entry) => [entry.vacancyId, entry.tagId]);
          for (const chunk of chunkRows(linkDeletes, 100)) {
            const clause = chunk.map(() => "(vacancy_id = ? AND tag_id = ?)").join(" OR ");
            const params: SqlValue[] = [];
            for (const [vacancyId, tagId] of chunk) params.push(vacancyId, tagId);
            await driver.run(`DELETE FROM vacancy_tags WHERE ${clause}`, params);
          }
          for (const chunk of chunkRows(
            Array.from(linkOps.values()).filter(
              (entry): entry is { vacancyId: number; tagId: number; row: LinkRow } =>
                entry.row !== null,
            ),
            100,
          )) {
            const params: SqlValue[] = [];
            for (const { vacancyId, tagId, row } of chunk) {
              params.push(vacancyId, tagId, row.createdAt);
            }
            await driver.run(
              `INSERT INTO vacancy_tags (vacancy_id, tag_id, created_at)
               VALUES ${rowPlaceholders(chunk.length, 3)}
               ON CONFLICT(vacancy_id, tag_id) DO UPDATE SET created_at = excluded.created_at`,
              params,
            );
          }
        }

        await driver.commit();
        return summary;
      } catch (error) {
        try {
          await driver.rollback();
        } catch {
          // A failed rollback must not hide the original error.
        }
        throw error;
      }
    },
    async getImages(hashes: string[]): Promise<ContactImageRow[]> {
      const unique = [...new Set(hashes)].sort();
      const found: ContactImageRow[] = [];
      for (let index = 0; index < unique.length; index += 500) {
        const chunk = unique.slice(index, index + 500);
        const placeholders = chunk.map(() => "?").join(", ");
        const rows = await all(
          `SELECT image_hash, bytes FROM contact_images
           WHERE image_hash IN (${placeholders}) ORDER BY image_hash`,
          chunk,
        );
        for (const row of rows) {
          found.push({
            hash: text(row.image_hash),
            bytesBase64: bytesToBase64(bytesOf(row.bytes)),
          });
        }
      }
      return found.sort((a, b) => a.hash.localeCompare(b.hash));
    },

    async applyImages(images: ContactImageRow[], now: Date): Promise<number> {
      await driver.begin();
      try {
        const createdAt = now.toISOString();
        let inserted = 0;
        let batch: Array<{ hash: string; bytes: Uint8Array }> = [];
        let batchBytes = 0;
        const flush = async (): Promise<void> => {
          if (batch.length === 0) return;
          const params: SqlValue[] = [];
          for (const row of batch) params.push(row.hash, row.bytes, createdAt);
          const info = await driver.run(
            `INSERT OR IGNORE INTO contact_images (image_hash, bytes, created_at)
             VALUES ${rowPlaceholders(batch.length, 3)}`,
            params,
          );
          inserted += info.changes;
          batch = [];
          batchBytes = 0;
        };
        for (const image of images) {
          const bytes = base64ToBytes(image.bytesBase64);
          if (
            batch.length >= 100 ||
            (batch.length > 0 && batchBytes + bytes.byteLength > 512 * 1024)
          ) {
            await flush();
          }
          batch.push({ hash: image.hash, bytes });
          batchBytes += bytes.byteLength;
        }
        await flush();
        await driver.commit();
        return inserted;
      } catch (error) {
        try {
          await driver.rollback();
        } catch {
          // A failed rollback must not hide the original error.
        }
        throw error;
      }
    },
    async listDevices(): Promise<PairedDevice[]> {
      const rows = await all(
        "SELECT id, name, platform, token_hash, created_at, last_sync_at FROM sync_devices ORDER BY created_at",
      );
      return rows.map((row) => ({
        id: text(row.id),
        name: text(row.name),
        platform: text(row.platform) as PairedDevice["platform"],
        tokenHash: nullableText(row.token_hash),
        createdAt: text(row.created_at),
        lastSyncAt: nullableText(row.last_sync_at),
      }));
    },

    async saveDevice(device: PairedDevice): Promise<void> {
      await driver.run(
        `INSERT INTO sync_devices (id, name, platform, token_hash, created_at, last_sync_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           platform = excluded.platform,
           token_hash = excluded.token_hash,
           created_at = excluded.created_at,
           last_sync_at = excluded.last_sync_at`,
        [
          device.id,
          device.name,
          device.platform,
          device.tokenHash,
          device.createdAt,
          device.lastSyncAt,
        ],
      );
    },

    async removeDevice(id: string): Promise<void> {
      await driver.run("DELETE FROM sync_devices WHERE id = ?", [id]);
    },

    async touchDevice(id: string, now: Date): Promise<void> {
      await driver.run("UPDATE sync_devices SET last_sync_at = ? WHERE id = ?", [
        now.toISOString(),
        id,
      ]);
    },
  };
}
