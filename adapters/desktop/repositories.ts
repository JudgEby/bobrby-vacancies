import { AsyncLocalStorage } from "node:async_hooks";
import type Database from "better-sqlite3";

import { parseBatch, parseTagSnapshot } from "../../core/domain/action-log";
import type { ContactKind } from "../../core/domain/ocr-validate";
import type {
  CachedOcrRow,
  ContactTextUpdate,
  OcrCandidate,
  Repositories,
} from "../../core/ports/repositories";
import { readRecentActions, recordAction } from "../../lib/action-log";
import {
  archiveMissing,
  countTagsInTab,
  countUntaggedInTab,
  countVacancies,
  createTag,
  deleteTag,
  getVacancy,
  hideEmployer,
  listTags,
  listVacancies,
  readContactImages,
  resolveTagFilter,
  restoreTag,
  setVacancyState,
  setVacancyTag,
  unhideEmployer,
  updateTag,
  writePreparedVacancy,
} from "../../lib/repository";
import { getSetting, setSetting } from "../../lib/settings";
import { createDesktopDeviceSyncRepository } from "./device-sync";
import {
  finishSyncRun,
  getCurrentSyncRun,
  getLastCompletedSyncRun,
  getLastSyncRun,
  startSyncRun,
  updateSyncRun,
} from "../../lib/sync-runs";
import type { TagRef, VacancyFacts } from "../../core/domain/models";

interface ActionLogDbRow {
  id: number;
  action: string;
  vacancy_id: number | null;
  unp: string | null;
  title: string;
  company: string | null;
  prev_status: string | null;
  next_status: string | null;
  batch: string | null;
  tag_id: number | null;
  tag_json: string | null;
  created_at: string;
}

const CHIP_COLUMNS = `id, action, vacancy_id, unp, title, company, prev_status, next_status,
  batch, tag_id, tag_json, created_at`;

/**
 * The desktop repository adapter: a `better-sqlite3` database behind the shared
 * async contracts. Calls are queued one at a time; a transaction holds the
 * queue while its `BEGIN IMMEDIATE` .. `COMMIT` runs.
 */
export function createDesktopRepositories(db: Database.Database): Repositories {
  const deviceSyncRepo = createDesktopDeviceSyncRepository(db);
  let queue: Promise<unknown> = Promise.resolve();
  // Marks calls made from inside `transaction(work)` so using the outer
  // repositories there fails loudly instead of queueing behind itself.
  const insideTransaction = new AsyncLocalStorage<boolean>();

  function enqueue<T>(work: () => T | Promise<T>): Promise<T> {
    const run = queue.then(work, work);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function build(txScoped: boolean): Repositories {
    const run = <T>(work: () => T | Promise<T>): Promise<T> => {
      if (txScoped) return Promise.resolve().then(work);
      if (insideTransaction.getStore() === true) {
        return Promise.reject(
          new Error("use the tx repositories passed to transaction work, not the outer ones"),
        );
      }
      return enqueue(work);
    };

    const repositories: Repositories = {
      vacancies: {
        upsert: (prepared, now) => run(() => writePreparedVacancy(db, prepared, now)),
        upsertMany: (prepared, now) =>
          run(() => {
            let inserted = 0;
            let updated = 0;
            for (const card of prepared) {
              const result = writePreparedVacancy(db, card, now);
              if (result.inserted) inserted += 1;
              else updated += 1;
            }
            return { inserted, updated };
          }),
        archiveMissing: (runStartedAt, now) => run(() => archiveMissing(db, runStartedAt, now)),
        list: (tab, now, window) => run(() => listVacancies(db, tab, now, window)),
        count: (tab, now, search = null, filter) =>
          run(() => countVacancies(db, tab, now, search, filter)),
        hasAny: () =>
          run(() => db.prepare("SELECT 1 AS present FROM vacancies LIMIT 1").get() !== undefined),
        get: (id, now) => run(() => getVacancy(db, id, now)),
        getFacts: (id) =>
          run(() => {
            const row = db
              .prepare(
                `SELECT v.title, v.company, v.unp, COALESCE(s.status, 'none') AS status
                 FROM vacancies v
                 LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
                 WHERE v.id = ?`,
              )
              .get(id) as
              | {
                  title: string;
                  company: string | null;
                  unp: string | null;
                  status: "none" | "favorite" | "responded" | "hidden";
                }
              | undefined;
            return row ?? null;
          }),
        getFactsMany: (ids) =>
          run(() => {
            const map = new Map<number, VacancyFacts>();
            for (let start = 0; start < ids.length; start += 500) {
              const chunk = ids.slice(start, start + 500);
              const marks = chunk.map(() => "?").join(", ");
              const rows = db
                .prepare(
                  `SELECT v.id, v.title, v.company, v.unp, COALESCE(s.status, 'none') AS status
                   FROM vacancies v
                   LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
                   WHERE v.id IN (${marks})`,
                )
                .all(...chunk) as Array<{
                id: number;
                title: string;
                company: string | null;
                unp: string | null;
                status: VacancyFacts["status"];
              }>;
              for (const row of rows) {
                map.set(Number(row.id), {
                  title: row.title,
                  company: row.company,
                  unp: row.unp,
                  status: row.status,
                });
              }
            }
            return map;
          }),
        readContactImages: (imageHashes) => run(() => readContactImages(db, imageHashes)),
        countTagsInTab: (tab, now) => run(() => countTagsInTab(db, tab, now)),
        countUntaggedInTab: (tab, now) => run(() => countUntaggedInTab(db, tab, now)),
        resolveTagFilter: (rawTags, rawMode) =>
          run(() => resolveTagFilter(db, rawTags, rawMode)),
      },
      state: {
        setVacancyState: (vacancyId, patch, now) =>
          run(() => {
            setVacancyState(db, vacancyId, patch, now);
          }),
        setVacancyStatusMany: (ids, status, now) =>
          run(() => {
            const stamp = now.toISOString();
            for (let start = 0; start < ids.length; start += 500) {
              const chunk = ids.slice(start, start + 500);
              const marks = chunk.map(() => "?").join(", ");
              db.prepare(
                `INSERT INTO vacancy_state (vacancy_id, status, note, updated_at)
                 SELECT v.id, ?, NULL, ? FROM vacancies v WHERE v.id IN (${marks})
                 ON CONFLICT(vacancy_id) DO UPDATE SET
                   status = excluded.status,
                   updated_at = excluded.updated_at`,
              ).run(status, stamp, ...chunk);
            }
          }),
        hideEmployer: (unp, company, now) =>
          run(() => {
            hideEmployer(db, unp, company, now);
          }),
        unhideEmployer: (unp, now) => run(() => unhideEmployer(db, unp, now)),
        getHiddenEmployer: (unp) =>
          run(() => {
            const row = db
              .prepare("SELECT company FROM employer_hidden WHERE unp = ?")
              .get(unp) as { company: string | null } | undefined;
            return row ?? null;
          }),
      },
      tags: {
        list: () => run(() => listTags(db)),
        get: (id) =>
          run(() => {
            const row = db
              .prepare("SELECT id, name, color FROM tags WHERE id = ?")
              .get(id) as TagRef | undefined;
            return row ?? null;
          }),
        knownIds: () =>
          run(() =>
            (db.prepare("SELECT id FROM tags").all() as { id: number }[]).map((row) => row.id),
          ),
        create: (name, color, now) => run(() => createTag(db, name, color, now)),
        update: (id, name, color, now) => run(() => updateTag(db, id, name, color, now)),
        delete: (id, now) => run(() => deleteTag(db, id, now)),
        restore: (snapshot, now) => run(() => restoreTag(db, snapshot, now)),
        vacancyIdsFor: (tagId) =>
          run(() =>
            (
              db
                .prepare("SELECT vacancy_id FROM vacancy_tags WHERE tag_id = ?")
                .all(tagId) as { vacancy_id: number }[]
            ).map((row) => row.vacancy_id),
          ),
        setVacancyTag: (vacancyId, tagId, attached, now) =>
          run(() => {
            setVacancyTag(db, vacancyId, tagId, attached, now);
          }),
      },
      settings: {
        get: (key) => run(() => getSetting(db, key)),
        set: (key, value, now) =>
          run(() => {
            setSetting(db, key, value, now);
          }),
      },
      actions: {
        record: (entry, now) =>
          run(() => {
            recordAction(db, entry, now);
          }),
        readRecent: (limit) => run(() => readRecentActions(db, limit)),
        getEntry: (id) =>
          run(() => {
            const row = db
              .prepare(`SELECT ${CHIP_COLUMNS} FROM action_log WHERE id = ?`)
              .get(id) as ActionLogDbRow | undefined;
            if (row === undefined) return null;
            return {
              id: row.id,
              action: row.action as
                | "status"
                | "hide-employer"
                | "unhide-employer"
                | "status-batch"
                | "tag-delete",
              title: row.title,
              company: row.company,
              prevStatus: row.prev_status as
                | "none"
                | "favorite"
                | "responded"
                | "hidden"
                | null,
              nextStatus: row.next_status as
                | "none"
                | "favorite"
                | "responded"
                | "hidden"
                | null,
              createdAt: row.created_at,
              vacancyId: row.vacancy_id,
              unp: row.unp,
              batch: parseBatch(row.batch),
              tag: parseTagSnapshot(row.tag_json),
            };
          }),
        remove: (id) =>
          run(() => {
            db.prepare("DELETE FROM action_log WHERE id = ?").run(id);
          }),
      },
      syncRuns: {
        start: (pid, now) => run(() => startSyncRun(db, pid, now)),
        update: (id, patch, now) =>
          run(() => {
            updateSyncRun(db, id, patch, now);
          }),
        finish: (id, status, patch, now) =>
          run(() => {
            finishSyncRun(db, id, status, patch, now);
          }),
        getCurrent: () => run(() => getCurrentSyncRun(db)),
        getLast: () => run(() => getLastSyncRun(db)),
        getLastCompleted: () => run(() => getLastCompletedSyncRun(db)),
      },
      ocr: {
        readCache: (engineVersion) =>
          run(() =>
            (
              db
                .prepare(
                  "SELECT image_hash AS imageHash, kind, text FROM ocr_cache WHERE engine = ?",
                )
                .all(engineVersion) as Array<{
                imageHash: string;
                kind: ContactKind;
                text: string;
              }>
            ).map((row): CachedOcrRow => ({
              imageHash: row.imageHash,
              kind: row.kind,
              text: row.text,
            })),
          ),
        findCandidates: (engineVersion, maxAttempts) =>
          run(() =>
            (
              db
                .prepare(
                  `SELECT DISTINCT c.image_hash AS imageHash, c.kind AS kind
                   FROM vacancy_contacts c
                   LEFT JOIN ocr_cache k ON k.image_hash = c.image_hash AND k.engine = ?
                   WHERE (k.image_hash IS NULL OR (k.valid = 0 AND k.attempts < ?))
                     AND (c.value IS NULL OR c.value = '' OR c.valid = 0)
                   ORDER BY c.image_hash`,
                )
                .all(engineVersion, maxAttempts) as Array<{
                imageHash: string;
                kind: ContactKind;
              }>
            ).map((row): OcrCandidate => ({ imageHash: row.imageHash, kind: row.kind })),
          ),
        upsertCache: (entry) =>
          run(() => {
            db.prepare(
              `INSERT INTO ocr_cache (image_hash, engine, kind, text, valid, attempts, created_at)
               VALUES (?, ?, ?, ?, ?, 1, ?)
               ON CONFLICT(image_hash, engine) DO UPDATE SET
                 kind = excluded.kind,
                 text = excluded.text,
                 valid = excluded.valid,
                 attempts = attempts + 1,
                 created_at = excluded.created_at`,
            ).run(
              entry.imageHash,
              entry.engine,
              entry.kind,
              entry.text,
              entry.valid ? 1 : 0,
              entry.createdAt,
            );
          }),
        upsertCaches: (entries) =>
          run(() => {
            const statement = db.prepare(
              `INSERT INTO ocr_cache (image_hash, engine, kind, text, valid, attempts, created_at)
               VALUES (?, ?, ?, ?, ?, 1, ?)
               ON CONFLICT(image_hash, engine) DO UPDATE SET
                 kind = excluded.kind,
                 text = excluded.text,
                 valid = excluded.valid,
                 attempts = attempts + 1,
                 created_at = excluded.created_at`,
            );
            for (const entry of entries) {
              statement.run(
                entry.imageHash,
                entry.engine,
                entry.kind,
                entry.text,
                entry.valid ? 1 : 0,
                entry.createdAt,
              );
            }
          }),
        applyContactText: (imageHash, value, valueRaw, valid) =>
          run(() => {
            db.prepare(
              `UPDATE vacancy_contacts SET value = ?, value_raw = ?, valid = ?
               WHERE image_hash = ?
                 AND (value IS NOT ? OR value_raw IS NOT ? OR valid IS NOT ?)`,
            ).run(
              value,
              valueRaw,
              valid ? 1 : 0,
              imageHash,
              value,
              valueRaw,
              valid ? 1 : 0,
            );
          }),
        applyContactTexts: (updates) =>
          run(() => {
            const statement = db.prepare(
              `UPDATE vacancy_contacts SET value = ?, value_raw = ?, valid = ?
               WHERE image_hash = ?
                 AND (value IS NOT ? OR value_raw IS NOT ? OR valid IS NOT ?)`,
            );
            for (const update of updates) {
              const flag = update.valid ? 1 : 0;
              statement.run(
                update.value,
                update.valueRaw,
                flag,
                update.imageHash,
                update.value,
                update.valueRaw,
                flag,
              );
            }
          }),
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
          db.exec("BEGIN IMMEDIATE");
          try {
            const result = await insideTransaction.run(true, () => work(txRepositories));
            db.exec("COMMIT");
            return result;
          } catch (error) {
            try {
              db.exec("ROLLBACK");
            } catch {
              // A failed rollback (for example after SQLite already rolled
              // back a failed COMMIT) must not hide the original error.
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
