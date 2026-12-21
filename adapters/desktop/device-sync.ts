import type Database from "better-sqlite3";

import {
  activeTagAliases,
  decodeTagAlias,
  pickHidden,
  pickLink,
  pickState,
  pickTag,
  tagAliasGroup,
  type ApplySummary,
  type DeviceInfo,
  type HiddenRow,
  type LinkRow,
  type OwnerPackage,
  type StateRow,
  type StubVacancy,
  type SyncInventory,
  type TagAliasPair,
  type TagAliasRecord,
  type TagRow,
  type TombstoneEntity,
  type TombstoneRow,
} from "../../core/domain/device-sync";
import type { VacancyStatus } from "../../core/domain/models";
import type { DeviceSyncRepository, PairedDevice } from "../../core/ports/device-sync";
import { assemblePackage } from "../../core/use-cases/device-sync";

const STUB_HASH = "stub";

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
        .prepare("SELECT external_id, last_seen_at FROM vacancies ORDER BY external_id")
        .all() as { external_id: string; last_seen_at: string }[];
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
        })),
        ownerUpdatedAt: latest.ts,
      };
    },

    async buildOwnerPackage({ device, onlyStubs, now }: { device: DeviceInfo; onlyStubs: string[]; now: Date }): Promise<OwnerPackage> {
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

      const referenced = new Set<string>();
      for (const row of state) referenced.add(row.externalId);
      for (const row of links) referenced.add(row.externalId);
      const wanted = [...new Set(onlyStubs)].filter((externalId) => referenced.has(externalId));
      const stubs: StubVacancy[] = [];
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

      return assemblePackage(device, { stubs, state, hidden, tags, links, tombstones }, now);
    },

    async applyOwnerPackage(
      pkg: OwnerPackage,
      now: Date,
      options?: { replace?: boolean },
    ): Promise<ApplySummary> {
      void now;
      const run = db.transaction((): ApplySummary => {
        const summary: ApplySummary = {
          stubs: 0,
          state: 0,
          hidden: 0,
          tags: 0,
          links: 0,
          dropped: 0,
        };

        if (options?.replace === true) {
          db.exec(`
            DELETE FROM action_log;
            DELETE FROM vacancy_state;
            DELETE FROM employer_hidden;
            DELETE FROM vacancy_tags;
            DELETE FROM tags;
            DELETE FROM sync_tombstones;
          `);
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
