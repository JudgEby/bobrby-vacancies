import type Database from "better-sqlite3";

import {
  STUB_HASH,
  activeTagAliases,
  decodeTagAlias,
  isStubRow,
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

interface StubDbRow {
  external_id: string;
  url: string;
  title: string;
  company: string | null;
  unp: string | null;
  salary_raw: string | null;
  city: string | null;
  published_raw: string;
  published_at: string;
  first_seen_at: string;
  last_seen_at: string;
}

interface StateDbRow {
  status: VacancyStatus;
  note: string | null;
  updated_at: string;
}

interface HiddenDbRow {
  company: string | null;
  created_at: string;
}

interface TagDbRow {
  id: number;
  name: string;
  name_key: string;
  color: string;
  created_at: string;
  updated_at: string;
}

interface LinkDbRow {
  created_at: string;
}

interface VacancyDbRow {
  external_id: string;
  url: string;
  title: string;
  description_html: string;
  description_text: string;
  salary_raw: string | null;
  contact_name: string | null;
  company: string | null;
  company_url: string | null;
  unp: string | null;
  city: string | null;
  published_raw: string;
  published_at: string;
  is_vip: number;
  first_seen_at: string;
  last_seen_at: string;
  removed_at: string | null;
  content_hash: string;
}

interface ContactDbRow {
  external_id: string;
  kind: string;
  position: number;
  operator: string | null;
  image_hash: string;
  value: string | null;
  value_raw: string | null;
  valid: number;
}

interface OcrDbRow {
  image_hash: string;
  engine: string;
  kind: string;
  text: string;
  valid: number;
  attempts: number;
  created_at: string;
}

const VACANCY_COLUMNS = `external_id, url, title, description_html, description_text, salary_raw,
  contact_name, company, company_url, unp, city, published_raw, published_at, is_vip,
  first_seen_at, last_seen_at, removed_at, content_hash`;

function toVacancy(row: VacancyDbRow): VacancyRow {
  return {
    externalId: row.external_id,
    url: row.url,
    title: row.title,
    descriptionHtml: row.description_html,
    descriptionText: row.description_text,
    salaryRaw: row.salary_raw,
    contactName: row.contact_name,
    company: row.company,
    companyUrl: row.company_url,
    unp: row.unp,
    city: row.city,
    publishedRaw: row.published_raw,
    publishedAt: row.published_at,
    isVip: row.is_vip === 1,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    removedAt: row.removed_at,
    contentHash: row.content_hash,
  };
}

function toContact(row: ContactDbRow): ContactRow {
  return {
    externalId: row.external_id,
    kind: row.kind as ContactKind,
    position: row.position,
    operator: row.operator,
    imageHash: row.image_hash,
    value: row.value,
    valueRaw: row.value_raw,
    valid: row.valid === 1,
  };
}

function toOcr(row: OcrDbRow): OcrCacheRow {
  return {
    imageHash: row.image_hash,
    engine: row.engine,
    kind: row.kind as ContactKind,
    text: row.text,
    valid: row.valid === 1,
    attempts: row.attempts,
    createdAt: row.created_at,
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

interface DeviceDbRow {
  id: string;
  name: string;
  platform: PairedDevice["platform"];
  token_hash: string | null;
  created_at: string;
  last_sync_at: string | null;
}

function toStub(row: StubDbRow): StubVacancy {
  return {
    externalId: row.external_id,
    url: row.url,
    title: row.title,
    company: row.company,
    unp: row.unp,
    salaryRaw: row.salary_raw,
    city: row.city,
    publishedRaw: row.published_raw,
    publishedAt: row.published_at,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  };
}

/**
 * The desktop face of device sync: reads the owner layer out of the SQLite
 * file and merges a phone's package in one `BEGIN IMMEDIATE` transaction.
 * Natural keys only; see `core/domain/device-sync.ts` for the conflict rules.
 */
export function createDesktopDeviceSyncRepository(db: Database.Database): DeviceSyncRepository {
  function getTombstone(entity: TombstoneEntity, key: string): TombstoneRow | null {
    const row = db
      .prepare("SELECT deleted_at FROM sync_tombstones WHERE entity = ? AND key = ?")
      .get(entity, key) as { deleted_at: string } | undefined;
    return row === undefined ? null : { entity, key, deletedAt: row.deleted_at };
  }

  function recordTombstone(row: TombstoneRow): void {
    db.prepare(
      `INSERT INTO sync_tombstones (entity, key, deleted_at) VALUES (?, ?, ?)
       ON CONFLICT(entity, key) DO UPDATE SET deleted_at = excluded.deleted_at
       WHERE excluded.deleted_at > sync_tombstones.deleted_at`,
    ).run(row.entity, row.key, row.deletedAt);
  }

  /** Rename pairs still in force; a later break (a new tag took the name) retires one. */
  function aliasPairs(): TagAliasPair[] {
    const rows = db
      .prepare(
        `SELECT entity, key, deleted_at FROM sync_tombstones
         WHERE entity IN ('tag-alias', 'tag-alias-break') ORDER BY deleted_at, key`,
      )
      .all() as { entity: string; key: string; deleted_at: string }[];
    const aliases: TagAliasRecord[] = [];
    const breaks: TagAliasRecord[] = [];
    for (const row of rows) {
      const pair = decodeTagAlias(row.key);
      if (pair === null) continue;
      const record = { ...pair, at: row.deleted_at };
      if (row.entity === "tag-alias") aliases.push(record);
      else breaks.push(record);
    }
    return activeTagAliases(aliases, breaks);
  }

  /** The newest tag tombstone under any name this tag ever carried. */
  function getTagTombstone(nameKey: string): TombstoneRow | null {
    let newest: TombstoneRow | null = null;
    for (const name of tagAliasGroup(nameKey, aliasPairs())) {
      const tomb = getTombstone("tag", name);
      if (tomb !== null && (newest === null || tomb.deletedAt > newest.deletedAt)) newest = tomb;
    }
    return newest;
  }

  function getLinkTombstone(externalId: string, nameKey: string): TombstoneRow | null {
    let newest: TombstoneRow | null = null;
    for (const name of tagAliasGroup(nameKey, aliasPairs())) {
      const tomb = getTombstone("vacancy-tag", `${externalId}:${name}`);
      if (tomb !== null && (newest === null || tomb.deletedAt > newest.deletedAt)) newest = tomb;
    }
    return newest;
  }

  function deleteLinkIfOlder(row: TombstoneRow, externalId: string, nameKey: string): void {
    const vacancy = db.prepare("SELECT id FROM vacancies WHERE external_id = ?").get(externalId) as
      | { id: number }
      | undefined;
    const tag = db.prepare("SELECT id FROM tags WHERE name_key = ?").get(nameKey) as
      | { id: number }
      | undefined;
    if (vacancy === undefined || tag === undefined) return;
    const link = db
      .prepare("SELECT created_at FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?")
      .get(vacancy.id, tag.id) as { created_at: string } | undefined;
    if (link !== undefined && row.deletedAt > link.created_at) {
      db.prepare("DELETE FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?").run(
        vacancy.id,
        tag.id,
      );
    }
  }

  function applyTombstone(row: TombstoneRow): void {
    if (row.entity === "tag-alias" || row.entity === "tag-alias-break") {
      recordTombstone(row);
      return;
    }
    recordTombstone(row);
    const tomb = getTombstone(row.entity, row.key);
    if (tomb === null) return;
    if (row.entity === "employer") {
      const local = db
        .prepare("SELECT created_at FROM employer_hidden WHERE unp = ?")
        .get(row.key) as { created_at: string } | undefined;
      if (local !== undefined && tomb.deletedAt > local.created_at) {
        db.prepare("DELETE FROM employer_hidden WHERE unp = ?").run(row.key);
      }
      return;
    }
    if (row.entity === "tag") {
      for (const name of tagAliasGroup(row.key, aliasPairs())) {
        if (name !== row.key) {
          recordTombstone({ entity: "tag", key: name, deletedAt: tomb.deletedAt });
        }
        const local = db
          .prepare("SELECT updated_at FROM tags WHERE name_key = ?")
          .get(name) as { updated_at: string } | undefined;
        if (local !== undefined && tomb.deletedAt > local.updated_at) {
          db.prepare("DELETE FROM tags WHERE name_key = ?").run(name);
        }
      }
      return;
    }
    const sep = row.key.indexOf(":");
    if (sep < 0) return;
    const externalId = row.key.slice(0, sep);
    const nameKey = row.key.slice(sep + 1);
    for (const name of tagAliasGroup(nameKey, aliasPairs())) {
      const full = `${externalId}:${name}`;
      if (full !== row.key) {
        recordTombstone({ entity: "vacancy-tag", key: full, deletedAt: tomb.deletedAt });
      }
      deleteLinkIfOlder(tomb, externalId, name);
    }
  }

  return {
    async readInventory(): Promise<SyncInventory> {
      const vacancies = db
        .prepare(
          "SELECT external_id, last_seen_at, content_hash, removed_at FROM vacancies ORDER BY external_id",
        )
        .all() as {
        external_id: string;
        last_seen_at: string;
        content_hash: string;
        removed_at: string | null;
      }[];
      const images = (
        db.prepare("SELECT image_hash FROM contact_images ORDER BY image_hash").all() as {
          image_hash: string;
        }[]
      ).map((row) => row.image_hash);
      const ocr = (
        db
          .prepare(
            "SELECT image_hash, engine, valid, attempts FROM ocr_cache ORDER BY image_hash, engine",
          )
          .all() as {
          image_hash: string;
          engine: string;
          valid: number;
          attempts: number;
        }[]
      ).map((row) => ({
        imageHash: row.image_hash,
        engine: row.engine,
        valid: row.valid === 1,
        attempts: row.attempts,
      }));
      const latest = db
        .prepare(
          `SELECT MAX(ts) AS ts FROM (
             SELECT MAX(updated_at) AS ts FROM vacancy_state
             UNION ALL SELECT MAX(created_at) FROM employer_hidden
             UNION ALL SELECT MAX(updated_at) FROM tags
             UNION ALL SELECT MAX(created_at) FROM vacancy_tags
             UNION ALL SELECT MAX(deleted_at) FROM sync_tombstones
           )`,
        )
        .get() as { ts: string | null };
      return {
        vacancies: vacancies.map((row) => ({
          externalId: row.external_id,
          lastSeenAt: row.last_seen_at,
          contentHash: row.content_hash,
          removedAt: row.removed_at,
        })),
        images,
        ocr,
        ownerUpdatedAt: latest.ts,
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
      const state = (
        db
          .prepare(
            `SELECT v.external_id, s.status, s.note, s.updated_at
             FROM vacancy_state s JOIN vacancies v ON v.id = s.vacancy_id
             ORDER BY v.external_id`,
          )
          .all() as (StateDbRow & { external_id: string })[]
      ).map((row): StateRow => ({
        externalId: row.external_id,
        status: row.status,
        note: row.note,
        updatedAt: row.updated_at,
      }));

      const hidden = (
        db.prepare("SELECT unp, company, created_at FROM employer_hidden ORDER BY unp").all() as (HiddenDbRow & { unp: string })[]
      ).map((row): HiddenRow => ({
        unp: row.unp,
        company: row.company,
        createdAt: row.created_at,
      }));

      const tags = (
        db
          .prepare("SELECT name, name_key, color, created_at, updated_at FROM tags ORDER BY name_key")
          .all() as TagDbRow[]
      ).map((row): TagRow => ({
        name: row.name,
        nameKey: row.name_key,
        color: row.color,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));

      const links = (
        db
          .prepare(
            `SELECT v.external_id, t.name_key AS tag_name_key, vt.created_at
             FROM vacancy_tags vt
             JOIN vacancies v ON v.id = vt.vacancy_id
             JOIN tags t ON t.id = vt.tag_id
             ORDER BY v.external_id, t.name_key`,
          )
          .all() as { external_id: string; tag_name_key: string; created_at: string }[]
      ).map((row): LinkRow => ({
        externalId: row.external_id,
        tagNameKey: row.tag_name_key,
        createdAt: row.created_at,
      }));

      const tombstones = (
        db.prepare("SELECT entity, key, deleted_at FROM sync_tombstones ORDER BY entity, key").all() as {
          entity: TombstoneEntity;
          key: string;
          deleted_at: string;
        }[]
      ).map((row): TombstoneRow => ({
        entity: row.entity,
        key: row.key,
        deletedAt: row.deleted_at,
      }));

      const realWanted = full
        ? (
            db
              .prepare(
                "SELECT external_id FROM vacancies WHERE content_hash != ? ORDER BY external_id",
              )
              .all(STUB_HASH) as { external_id: string }[]
          ).map((row) => row.external_id)
        : [...new Set(vacancyIds)].sort();
      const vacancies: VacancyRow[] = [];
      for (let index = 0; index < realWanted.length; index += 500) {
        const chunk = realWanted.slice(index, index + 500);
        const placeholders = chunk.map(() => "?").join(", ");
        const rows = db
          .prepare(
            `SELECT ${VACANCY_COLUMNS} FROM vacancies
             WHERE external_id IN (${placeholders}) AND content_hash != ?
             ORDER BY external_id`,
          )
          .all(...chunk, STUB_HASH) as VacancyDbRow[];
        for (const row of rows) vacancies.push(toVacancy(row));
      }

      const stubs: StubVacancy[] = [];
      if (full) {
        const rows = db
          .prepare(
            `SELECT external_id, url, title, company, unp, salary_raw, city, published_raw,
                    published_at, first_seen_at, last_seen_at
             FROM vacancies WHERE content_hash = ? ORDER BY external_id`,
          )
          .all(STUB_HASH) as StubDbRow[];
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
          const rows = db
            .prepare(
              `SELECT external_id, url, title, company, unp, salary_raw, city, published_raw,
                      published_at, first_seen_at, last_seen_at
               FROM vacancies WHERE external_id IN (${placeholders}) ORDER BY external_id`,
            )
            .all(...chunk) as StubDbRow[];
          for (const row of rows) stubs.push(toStub(row));
        }
      }

      const contacts: ContactRow[] = [];
      if (full) {
        const rows = db
          .prepare(
            `SELECT v.external_id, c.kind, c.position, c.operator, c.image_hash, c.value,
                    c.value_raw, c.valid
             FROM vacancy_contacts c JOIN vacancies v ON v.id = c.vacancy_id
             ORDER BY v.external_id, c.position, c.image_hash`,
          )
          .all() as ContactDbRow[];
        for (const row of rows) contacts.push(toContact(row));
      } else if (realWanted.length > 0) {
        for (let index = 0; index < realWanted.length; index += 500) {
          const chunk = realWanted.slice(index, index + 500);
          const placeholders = chunk.map(() => "?").join(", ");
          const rows = db
            .prepare(
              `SELECT v.external_id, c.kind, c.position, c.operator, c.image_hash, c.value,
                      c.value_raw, c.valid
               FROM vacancy_contacts c JOIN vacancies v ON v.id = c.vacancy_id
               WHERE v.external_id IN (${placeholders})
               ORDER BY v.external_id, c.position, c.image_hash`,
            )
            .all(...chunk) as ContactDbRow[];
          for (const row of rows) contacts.push(toContact(row));
        }
      }

      const ocrCache: OcrCacheRow[] = [];
      if (full) {
        const rows = db
          .prepare(
            `SELECT image_hash, engine, kind, text, valid, attempts, created_at
             FROM ocr_cache ORDER BY image_hash, engine`,
          )
          .all() as OcrDbRow[];
        for (const row of rows) ocrCache.push(toOcr(row));
      } else if (ocrKeys.length > 0) {
        const wanted = new Set(ocrKeys.map((key) => `${key.imageHash}\u0000${key.engine}`));
        const rows = db
          .prepare(
            `SELECT image_hash, engine, kind, text, valid, attempts, created_at
             FROM ocr_cache ORDER BY image_hash, engine`,
          )
          .all() as OcrDbRow[];
        for (const row of rows) {
          if (wanted.has(`${row.image_hash}\u0000${row.engine}`)) ocrCache.push(toOcr(row));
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
      const run = db.transaction((): ApplySummary => {
        const summary = emptySummary();

        if (options?.replace === true) {
          db.exec(`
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

        // The catalogue goes first, then the owner layer that points at it.
        const findVacancyRow = db.prepare(
          `SELECT ${VACANCY_COLUMNS} FROM vacancies WHERE external_id = ?`,
        );
        const insertVacancy = db.prepare(
          `INSERT INTO vacancies (${VACANCY_COLUMNS})
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const updateVacancy = db.prepare(
          `UPDATE vacancies SET
             url = ?, title = ?, description_html = ?, description_text = ?, salary_raw = ?,
             contact_name = ?, company = ?, company_url = ?, unp = ?, city = ?, published_raw = ?,
             published_at = ?, is_vip = ?, first_seen_at = ?, last_seen_at = ?, removed_at = ?,
             content_hash = ?
           WHERE external_id = ?`,
        );
        const vacancyParams = (row: VacancyRow): (string | number | null)[] => [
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
        for (const remote of pkg.vacancies) {
          const existing = findVacancyRow.get(remote.externalId) as VacancyDbRow | undefined;
          const localRow = existing === undefined ? null : toVacancy(existing);
          const picked = pickVacancy(localRow, remote);
          if (localRow === null) {
            insertVacancy.run(...vacancyParams(picked));
            summary.vacancies += 1;
          } else if (picked !== localRow) {
            updateVacancy.run(...vacancyParams(picked).slice(1), remote.externalId);
            summary.vacancies += 1;
          }
        }

        const vacancyCache = new Map<string, { id: number; isStub: boolean } | null>();
        const findVacancy = (externalId: string): { id: number; isStub: boolean } | null => {
          if (vacancyCache.has(externalId)) return vacancyCache.get(externalId) ?? null;
          const row = db
            .prepare("SELECT id, content_hash FROM vacancies WHERE external_id = ?")
            .get(externalId) as { id: number; content_hash: string } | undefined;
          const found =
            row === undefined ? null : { id: row.id, isStub: row.content_hash === STUB_HASH };
          vacancyCache.set(externalId, found);
          return found;
        };

        const insertStub = (stub: StubVacancy): void => {
          const info = db
            .prepare(
              `INSERT INTO vacancies (
                 external_id, url, title, description_html, description_text, salary_raw,
                 contact_name, company, company_url, unp, city, published_raw, published_at,
                 is_vip, first_seen_at, last_seen_at, removed_at, content_hash
               ) VALUES (?, ?, ?, '', '', ?, NULL, ?, NULL, ?, ?, ?, ?, 0, ?, ?, NULL, ?)`,
            )
            .run(
              stub.externalId,
              stub.url,
              stub.title,
              stub.salaryRaw,
              stub.company,
              stub.unp,
              stub.city,
              stub.publishedRaw,
              stub.publishedAt,
              stub.firstSeenAt,
              stub.lastSeenAt,
              STUB_HASH,
            );
          vacancyCache.set(stub.externalId, { id: Number(info.lastInsertRowid), isStub: true });
          summary.stubs += 1;
        };

        for (const stub of pkg.stubs) {
          if (findVacancy(stub.externalId) === null) insertStub(stub);
        }

        const findContact = db.prepare(
          `SELECT id, position, operator, value, value_raw, valid FROM vacancy_contacts
           WHERE vacancy_id = ? AND kind = ? AND image_hash = ?`,
        );
        const insertContact = db.prepare(
          `INSERT INTO vacancy_contacts
             (vacancy_id, kind, position, operator, image_hash, value, value_raw, valid)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const updateContact = db.prepare(
          `UPDATE vacancy_contacts SET position = ?, operator = ?, value = ?, value_raw = ?, valid = ?
           WHERE id = ?`,
        );
        for (const remote of pkg.contacts) {
          const vacancy = findVacancy(remote.externalId);
          if (vacancy === null) continue;
          const row = findContact.get(vacancy.id, remote.kind, remote.imageHash) as
            | {
                id: number;
                position: number;
                operator: string | null;
                value: string | null;
                value_raw: string | null;
                valid: number;
              }
            | undefined;
          const localRow: ContactRow | null =
            row === undefined
              ? null
              : {
                  externalId: remote.externalId,
                  kind: remote.kind,
                  position: row.position,
                  operator: row.operator,
                  imageHash: remote.imageHash,
                  value: row.value,
                  valueRaw: row.value_raw,
                  valid: row.valid === 1,
                };
          const picked = pickContact(localRow, remote);
          if (row === undefined) {
            insertContact.run(
              vacancy.id,
              remote.kind,
              picked.position,
              picked.operator,
              remote.imageHash,
              picked.value,
              picked.valueRaw,
              picked.valid ? 1 : 0,
            );
            summary.contacts += 1;
          } else if (picked !== localRow) {
            updateContact.run(
              picked.position,
              picked.operator,
              picked.value,
              picked.valueRaw,
              picked.valid ? 1 : 0,
              row.id,
            );
            summary.contacts += 1;
          }
        }

        const findOcr = db.prepare(
          `SELECT kind, text, valid, attempts, created_at FROM ocr_cache
           WHERE image_hash = ? AND engine = ?`,
        );
        const insertOcr = db.prepare(
          `INSERT INTO ocr_cache (image_hash, engine, kind, text, valid, attempts, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );
        const updateOcr = db.prepare(
          `UPDATE ocr_cache SET kind = ?, text = ?, valid = ?, attempts = ?, created_at = ?
           WHERE image_hash = ? AND engine = ?`,
        );
        for (const remote of pkg.ocrCache) {
          const row = findOcr.get(remote.imageHash, remote.engine) as
            | { kind: string; text: string; valid: number; attempts: number; created_at: string }
            | undefined;
          const localRow: OcrCacheRow | null =
            row === undefined
              ? null
              : {
                  imageHash: remote.imageHash,
                  engine: remote.engine,
                  kind: row.kind as ContactKind,
                  text: row.text,
                  valid: row.valid === 1,
                  attempts: row.attempts,
                  createdAt: row.created_at,
                };
          const picked = pickOcrCache(localRow, remote);
          if (row === undefined) {
            insertOcr.run(
              remote.imageHash,
              remote.engine,
              picked.kind,
              picked.text,
              picked.valid ? 1 : 0,
              picked.attempts,
              picked.createdAt,
            );
            summary.ocr += 1;
          } else if (picked !== localRow) {
            updateOcr.run(
              picked.kind,
              picked.text,
              picked.valid ? 1 : 0,
              picked.attempts,
              picked.createdAt,
              remote.imageHash,
              remote.engine,
            );
            summary.ocr += 1;
          }
        }

        // Renames first, so a deletion arriving under an old name is mapped
        // to the tag's current name before it is applied.
        const isAlias = (entity: TombstoneRow["entity"]): boolean =>
          entity === "tag-alias" || entity === "tag-alias-break";
        for (const tombstone of pkg.tombstones) {
          if (isAlias(tombstone.entity)) applyTombstone(tombstone);
        }
        for (const tombstone of pkg.tombstones) {
          if (!isAlias(tombstone.entity)) applyTombstone(tombstone);
        }

        for (const remote of pkg.state) {
          const vacancy = findVacancy(remote.externalId);
          if (vacancy === null) {
            summary.dropped += 1;
            continue;
          }
          const local = db
            .prepare("SELECT status, note, updated_at FROM vacancy_state WHERE vacancy_id = ?")
            .get(vacancy.id) as StateDbRow | undefined;
          const localRow: StateRow | null =
            local === undefined
              ? null
              : {
                  externalId: remote.externalId,
                  status: local.status,
                  note: local.note,
                  updatedAt: local.updated_at,
                };
          const picked = pickState(localRow, remote);
          if (local === undefined) {
            db.prepare(
              "INSERT INTO vacancy_state (vacancy_id, status, note, updated_at) VALUES (?, ?, ?, ?)",
            ).run(vacancy.id, picked.status, picked.note, picked.updatedAt);
            summary.state += 1;
          } else if (picked.updatedAt !== local.updated_at) {
            db.prepare(
              "UPDATE vacancy_state SET status = ?, note = ?, updated_at = ? WHERE vacancy_id = ?",
            ).run(picked.status, picked.note, picked.updatedAt, vacancy.id);
            summary.state += 1;
          }
        }

        for (const remote of pkg.hidden) {
          const local = db
            .prepare("SELECT company, created_at FROM employer_hidden WHERE unp = ?")
            .get(remote.unp) as HiddenDbRow | undefined;
          const localRow: HiddenRow | null =
            local === undefined
              ? null
              : { unp: remote.unp, company: local.company, createdAt: local.created_at };
          const picked = pickHidden(localRow, remote, getTombstone("employer", remote.unp));
          if (picked === null) {
            if (local !== undefined) {
              db.prepare("DELETE FROM employer_hidden WHERE unp = ?").run(remote.unp);
            }
            continue;
          }
          if (local === undefined) {
            db.prepare(
              "INSERT INTO employer_hidden (unp, company, created_at) VALUES (?, ?, ?)",
            ).run(remote.unp, remote.company, remote.createdAt);
            summary.hidden += 1;
          } else if (remote.createdAt > local.created_at) {
            db.prepare("UPDATE employer_hidden SET company = ?, created_at = ? WHERE unp = ?").run(
              remote.company,
              remote.createdAt,
              remote.unp,
            );
            summary.hidden += 1;
          }
        }

        for (const remote of pkg.tags) {
          const local = db
            .prepare(
              "SELECT id, name, name_key, color, created_at, updated_at FROM tags WHERE name_key = ?",
            )
            .get(remote.nameKey) as TagDbRow | undefined;
          const localRow: TagRow | null =
            local === undefined
              ? null
              : {
                  name: local.name,
                  nameKey: local.name_key,
                  color: local.color,
                  createdAt: local.created_at,
                  updatedAt: local.updated_at,
                };
          const picked = pickTag(localRow, remote, getTagTombstone(remote.nameKey));
          if (picked === null) {
            if (local !== undefined) {
              db.prepare("DELETE FROM tags WHERE id = ?").run(local.id);
            }
            continue;
          }
          if (local === undefined) {
            db.prepare(
              "INSERT INTO tags (name, name_key, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ).run(remote.name, remote.nameKey, remote.color, remote.createdAt, remote.updatedAt);
            summary.tags += 1;
          } else if (remote.updatedAt > local.updated_at) {
            db.prepare("UPDATE tags SET name = ?, color = ?, updated_at = ? WHERE id = ?").run(
              remote.name,
              remote.color,
              remote.updatedAt,
              local.id,
            );
            summary.tags += 1;
          }
        }

        for (const remote of pkg.links) {
          const vacancy = findVacancy(remote.externalId);
          if (vacancy === null) continue;
          const tag = db
            .prepare("SELECT id FROM tags WHERE name_key = ?")
            .get(remote.tagNameKey) as { id: number } | undefined;
          if (tag === undefined) continue;
          const local = db
            .prepare("SELECT created_at FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?")
            .get(vacancy.id, tag.id) as LinkDbRow | undefined;
          const localRow: LinkRow | null =
            local === undefined
              ? null
              : {
                  externalId: remote.externalId,
                  tagNameKey: remote.tagNameKey,
                  createdAt: local.created_at,
                };
          const picked = pickLink(
            localRow,
            remote,
            getLinkTombstone(remote.externalId, remote.tagNameKey),
          );
          if (picked === null) {
            if (local !== undefined) {
              db.prepare("DELETE FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?").run(
                vacancy.id,
                tag.id,
              );
            }
            continue;
          }
          if (local === undefined) {
            db.prepare(
              "INSERT INTO vacancy_tags (vacancy_id, tag_id, created_at) VALUES (?, ?, ?)",
            ).run(vacancy.id, tag.id, remote.createdAt);
            summary.links += 1;
          } else if (remote.createdAt > local.created_at) {
            db.prepare(
              "UPDATE vacancy_tags SET created_at = ? WHERE vacancy_id = ? AND tag_id = ?",
            ).run(remote.createdAt, vacancy.id, tag.id);
            summary.links += 1;
          }
        }

        return summary;
      });
      return run();
    },

    async getImages(hashes: string[]): Promise<ContactImageRow[]> {
      const unique = [...new Set(hashes)].sort();
      const found: ContactImageRow[] = [];
      for (let index = 0; index < unique.length; index += 500) {
        const chunk = unique.slice(index, index + 500);
        const placeholders = chunk.map(() => "?").join(", ");
        const rows = db
          .prepare(
            `SELECT image_hash, bytes FROM contact_images
             WHERE image_hash IN (${placeholders}) ORDER BY image_hash`,
          )
          .all(...chunk) as { image_hash: string; bytes: Buffer }[];
        for (const row of rows) {
          found.push({ hash: row.image_hash, bytesBase64: Buffer.from(row.bytes).toString("base64") });
        }
      }
      return found.sort((a, b) => a.hash.localeCompare(b.hash));
    },

    async applyImages(images: ContactImageRow[], now: Date): Promise<number> {
      const run = db.transaction((rows: ContactImageRow[]): number => {
        const insert = db.prepare(
          "INSERT OR IGNORE INTO contact_images (image_hash, bytes, created_at) VALUES (?, ?, ?)",
        );
        const createdAt = now.toISOString();
        let inserted = 0;
        for (const image of rows) {
          const info = insert.run(image.hash, Buffer.from(image.bytesBase64, "base64"), createdAt);
          inserted += info.changes;
        }
        return inserted;
      });
      return run(images);
    },

    async listDevices(): Promise<PairedDevice[]> {
      const rows = db
        .prepare(
          "SELECT id, name, platform, token_hash, created_at, last_sync_at FROM sync_devices ORDER BY created_at",
        )
        .all() as DeviceDbRow[];
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        platform: row.platform,
        tokenHash: row.token_hash,
        createdAt: row.created_at,
        lastSyncAt: row.last_sync_at,
      }));
    },

    async saveDevice(device: PairedDevice): Promise<void> {
      db.prepare(
        `INSERT INTO sync_devices (id, name, platform, token_hash, created_at, last_sync_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           platform = excluded.platform,
           token_hash = excluded.token_hash,
           created_at = excluded.created_at,
           last_sync_at = excluded.last_sync_at`,
      ).run(
        device.id,
        device.name,
        device.platform,
        device.tokenHash,
        device.createdAt,
        device.lastSyncAt,
      );
    },

    async removeDevice(id: string): Promise<void> {
      db.prepare("DELETE FROM sync_devices WHERE id = ?").run(id);
    },

    async touchDevice(id: string, now: Date): Promise<void> {
      db.prepare("UPDATE sync_devices SET last_sync_at = ? WHERE id = ?").run(
        now.toISOString(),
        id,
      );
    },
  };
}
