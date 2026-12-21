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
import type { SqlDriver, SqlRow, SqlValue } from "./sql-driver";

const STUB_HASH = "stub";

function text(value: unknown): string {
  return String(value ?? "");
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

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
        "SELECT external_id, last_seen_at FROM vacancies ORDER BY external_id",
      );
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
        })),
        ownerUpdatedAt: latest === undefined ? null : nullableText(latest.ts),
      };
    },

    async buildOwnerPackage({
      device,
      onlyStubs,
      now,
    }: {
      device: DeviceInfo;
      onlyStubs: string[];
      now: Date;
    }): Promise<OwnerPackage> {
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

      const referenced = new Set<string>();
      for (const row of state) referenced.add(row.externalId);
      for (const row of links) referenced.add(row.externalId);
      const wanted = [...new Set(onlyStubs)].filter((externalId) => referenced.has(externalId));
      const stubs: StubVacancy[] = [];
      for (let index = 0; index < wanted.length; index += 500) {
        const chunk = wanted.slice(index, index + 500);
        const placeholders = chunk.map(() => "?").join(", ");
        const rows = await all(
          `SELECT external_id, url, title, company, unp, salary_raw, city, published_raw,
                  published_at, first_seen_at, last_seen_at
           FROM vacancies WHERE external_id IN (${placeholders}) ORDER BY external_id`,
          chunk,
        );
        for (const row of rows) {
          stubs.push({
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
        }
      }

      return assemblePackage(device, { stubs, state, hidden, tags, links, tombstones }, now);
    },

    async applyOwnerPackage(
      pkg: OwnerPackage,
      now: Date,
      options?: { replace?: boolean },
    ): Promise<ApplySummary> {
      void now;
      await driver.begin();
      try {
        const summary: ApplySummary = {
          stubs: 0,
          state: 0,
          hidden: 0,
          tags: 0,
          links: 0,
          dropped: 0,
        };

        if (options?.replace === true) {
          await driver.exec(`
            DELETE FROM action_log;
            DELETE FROM vacancy_state;
            DELETE FROM employer_hidden;
            DELETE FROM vacancy_tags;
            DELETE FROM tags;
            DELETE FROM sync_tombstones;
          `);
        }

        const vacancyCache = new Map<string, { id: number; isStub: boolean } | null>();
        const findVacancy = async (
          externalId: string,
        ): Promise<{ id: number; isStub: boolean } | null> => {
          if (vacancyCache.has(externalId)) return vacancyCache.get(externalId) ?? null;
          const row = await first(
            "SELECT id, content_hash FROM vacancies WHERE external_id = ?",
            [externalId],
          );
          const found =
            row === undefined
              ? null
              : { id: Number(row.id), isStub: text(row.content_hash) === STUB_HASH };
          vacancyCache.set(externalId, found);
          return found;
        };

        const insertStub = async (stub: StubVacancy): Promise<void> => {
          const info = await driver.run(
            `INSERT INTO vacancies (
               external_id, url, title, description_html, description_text, salary_raw,
               contact_name, company, company_url, unp, city, published_raw, published_at,
               is_vip, first_seen_at, last_seen_at, removed_at, content_hash
             ) VALUES (?, ?, ?, '', '', ?, NULL, ?, NULL, ?, ?, ?, ?, 0, ?, ?, NULL, ?)`,
            [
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
            ],
          );
          vacancyCache.set(stub.externalId, { id: info.lastId, isStub: true });
          summary.stubs += 1;
        };

        for (const stub of pkg.stubs) {
          if ((await findVacancy(stub.externalId)) === null) await insertStub(stub);
        }

        const isAlias = (entity: TombstoneRow["entity"]): boolean =>
          entity === "tag-alias" || entity === "tag-alias-break";
        for (const tombstone of pkg.tombstones) {
          if (isAlias(tombstone.entity)) await applyTombstone(tombstone);
        }
        for (const tombstone of pkg.tombstones) {
          if (!isAlias(tombstone.entity)) await applyTombstone(tombstone);
        }

        for (const remote of pkg.state) {
          const vacancy = await findVacancy(remote.externalId);
          if (vacancy === null) {
            summary.dropped += 1;
            continue;
          }
          const local = await first(
            "SELECT status, note, updated_at FROM vacancy_state WHERE vacancy_id = ?",
            [vacancy.id],
          );
          const localRow: StateRow | null =
            local === undefined
              ? null
              : {
                  externalId: remote.externalId,
                  status: text(local.status) as VacancyStatus,
                  note: nullableText(local.note),
                  updatedAt: text(local.updated_at),
                };
          const picked = pickState(localRow, remote);
          if (local === undefined) {
            await driver.run(
              "INSERT INTO vacancy_state (vacancy_id, status, note, updated_at) VALUES (?, ?, ?, ?)",
              [vacancy.id, picked.status, picked.note, picked.updatedAt],
            );
            summary.state += 1;
          } else if (picked.updatedAt !== text(local.updated_at)) {
            await driver.run(
              "UPDATE vacancy_state SET status = ?, note = ?, updated_at = ? WHERE vacancy_id = ?",
              [picked.status, picked.note, picked.updatedAt, vacancy.id],
            );
            summary.state += 1;
          }
        }

        for (const remote of pkg.hidden) {
          const local = await first(
            "SELECT company, created_at FROM employer_hidden WHERE unp = ?",
            [remote.unp],
          );
          const localRow: HiddenRow | null =
            local === undefined
              ? null
              : {
                  unp: remote.unp,
                  company: nullableText(local.company),
                  createdAt: text(local.created_at),
                };
          const picked = pickHidden(localRow, remote, await getTombstone("employer", remote.unp));
          if (picked === null) {
            if (local !== undefined) {
              await driver.run("DELETE FROM employer_hidden WHERE unp = ?", [remote.unp]);
            }
            continue;
          }
          if (local === undefined) {
            await driver.run(
              "INSERT INTO employer_hidden (unp, company, created_at) VALUES (?, ?, ?)",
              [remote.unp, remote.company, remote.createdAt],
            );
            summary.hidden += 1;
          } else if (remote.createdAt > text(local.created_at)) {
            await driver.run(
              "UPDATE employer_hidden SET company = ?, created_at = ? WHERE unp = ?",
              [remote.company, remote.createdAt, remote.unp],
            );
            summary.hidden += 1;
          }
        }

        for (const remote of pkg.tags) {
          const local = await first(
            "SELECT id, name, name_key, color, created_at, updated_at FROM tags WHERE name_key = ?",
            [remote.nameKey],
          );
          const localRow: TagRow | null =
            local === undefined
              ? null
              : {
                  name: text(local.name),
                  nameKey: text(local.name_key),
                  color: text(local.color),
                  createdAt: text(local.created_at),
                  updatedAt: text(local.updated_at),
                };
          const picked = pickTag(localRow, remote, await getTagTombstone(remote.nameKey));
          if (picked === null) {
            if (local !== undefined) {
              await driver.run("DELETE FROM tags WHERE id = ?", [Number(local.id)]);
            }
            continue;
          }
          if (local === undefined) {
            await driver.run(
              "INSERT INTO tags (name, name_key, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
              [remote.name, remote.nameKey, remote.color, remote.createdAt, remote.updatedAt],
            );
            summary.tags += 1;
          } else if (remote.updatedAt > text(local.updated_at)) {
            await driver.run(
              "UPDATE tags SET name = ?, color = ?, updated_at = ? WHERE id = ?",
              [remote.name, remote.color, remote.updatedAt, Number(local.id)],
            );
            summary.tags += 1;
          }
        }

        for (const remote of pkg.links) {
          const vacancy = await findVacancy(remote.externalId);
          if (vacancy === null) continue;
          const tag = await first("SELECT id FROM tags WHERE name_key = ?", [remote.tagNameKey]);
          if (tag === undefined) continue;
          const tagId = Number(tag.id);
          const local = await first(
            "SELECT created_at FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?",
            [vacancy.id, tagId],
          );
          const localRow: LinkRow | null =
            local === undefined
              ? null
              : {
                  externalId: remote.externalId,
                  tagNameKey: remote.tagNameKey,
                  createdAt: text(local.created_at),
                };
          const picked = pickLink(
            localRow,
            remote,
            await getLinkTombstone(remote.externalId, remote.tagNameKey),
          );
          if (picked === null) {
            if (local !== undefined) {
              await driver.run("DELETE FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?", [
                vacancy.id,
                tagId,
              ]);
            }
            continue;
          }
          if (local === undefined) {
            await driver.run(
              "INSERT INTO vacancy_tags (vacancy_id, tag_id, created_at) VALUES (?, ?, ?)",
              [vacancy.id, tagId, remote.createdAt],
            );
            summary.links += 1;
          } else if (remote.createdAt > text(local.created_at)) {
            await driver.run(
              "UPDATE vacancy_tags SET created_at = ? WHERE vacancy_id = ? AND tag_id = ?",
              [remote.createdAt, vacancy.id, tagId],
            );
            summary.links += 1;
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
