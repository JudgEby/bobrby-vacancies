import type Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

import { migrateSchema as migrateLegacySchema, SCHEMA_SQL } from "./schema";

/**
 * Versioned schema migrations for `data/app.db`.
 *
 * The database carries its own schema version in `PRAGMA user_version`. Every
 * change to tables or columns becomes an ordered step in `MIGRATIONS`; a step
 * that has shipped is never edited, so a database from any older release can
 * walk through all the steps it missed in one open. A fresh database starts at
 * version 0 with no tables and takes the same path.
 *
 * Before a database that already holds tables is changed, a complete copy is
 * saved under `<data>/backups/` (`VACUUM INTO`, consistent under WAL). Every
 * step commits in its own transaction together with the version bump; if a
 * step or the final `integrity_check` fails, the copy is put back and the open
 * reports the failure with the data untouched. Backups are never deleted
 * automatically.
 */
export interface Migration {
  /** This step moves a database from `version - 1` to `version`. */
  version: number;
  name: string;
  up(db: Database.Database): void;
}

export interface MigrationOptions {
  /** Step list; defaults to the shipped list. Tests inject their own chains. */
  migrations?: Migration[];
  /** Clock for backup file names; defaults to now. */
  now?: Date;
  /** Integrity result; defaults to `PRAGMA integrity_check`. Tests inject a failure. */
  integrityCheck?: (db: Database.Database) => string;
}

export interface MigrationResult {
  from: number;
  to: number;
  /** The copy taken before changing this database, or null when none was needed. */
  backup: string | null;
}

/**
 * The shipped migration list. Version 1 is the schema that existed before
 * versioning: the baseline DDL plus the columns that earlier ad-hoc
 * `migrateSchema` added to an existing `action_log` table.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "baseline",
    up(db) {
      db.exec(SCHEMA_SQL);
      migrateLegacySchema(db);
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** The database was made by a newer version of the program than this one. */
export class SchemaTooNewError extends Error {
  constructor(
    public readonly found: number,
    public readonly supported: number,
  ) {
    super(
      `База данных создана более новой версией программы (версия схемы ${found}, ` +
        `эта программа понимает до ${supported}). Данные не изменены. ` +
        `Установите новую версию программы и откройте её снова.`,
    );
    this.name = "SchemaTooNewError";
  }
}

/** A migration could not finish; when a backup existed the database was restored from it. */
export class MigrationError extends Error {
  constructor(
    message: string,
    public readonly backupPath: string | null,
    public readonly restored: boolean,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "MigrationError";
  }
}

function closeQuietly(db: Database.Database): void {
  try {
    if (db.open) db.close();
  } catch {
    // The handle is about to be discarded; nothing else can be done with it.
  }
}

function readVersion(db: Database.Database): number {
  return Number(db.pragma("user_version", { simple: true }));
}

function hasUserTables(db: Database.Database): boolean {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .get() as { n: number };
  return row.n > 0;
}

function backupStamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-");
}

/** `<app>-v<from>-to-v<to>-<stamp>.db`, made unique if two opens share a millisecond. */
export function backupFileName(
  databasePath: string,
  fromVersion: number,
  toVersion: number,
  now: Date,
): string {
  const ext = extname(databasePath);
  const stem = ext === "" ? basename(databasePath) : basename(databasePath, ext);
  return `${stem}-v${fromVersion}-to-v${toVersion}-${backupStamp(now)}${ext}`;
}

function writeBackup(
  db: Database.Database,
  databasePath: string,
  fromVersion: number,
  toVersion: number,
  now: Date,
): string {
  const folder = join(dirname(databasePath), "backups");
  mkdirSync(folder, { recursive: true });
  const name = backupFileName(databasePath, fromVersion, toVersion, now);
  let target = join(folder, name);
  for (let suffix = 2; existsSync(target); suffix += 1) {
    const ext = extname(name);
    target = join(folder, `${name.slice(0, -ext.length)}-${suffix}${ext}`);
  }
  // VACUUM INTO writes a consistent standalone copy even while WAL holds rows.
  db.prepare("VACUUM INTO ?").run(target);
  return target;
}

/** Puts the pre-migration copy back over the database file and removes its WAL sidecars. */
function restoreBackup(db: Database.Database, databasePath: string, backupPath: string): void {
  closeQuietly(db);
  rmSync(`${databasePath}-wal`, { force: true });
  rmSync(`${databasePath}-shm`, { force: true });
  copyFileSync(backupPath, databasePath);
}

function defaultIntegrityCheck(db: Database.Database): string {
  return String(db.pragma("integrity_check", { simple: true }));
}

function checkContiguous(migrations: Migration[], after: number): void {
  let expected = after + 1;
  for (const step of migrations) {
    if (step.version !== expected) {
      throw new Error(
        `migration ${step.name} has version ${step.version}; expected ${expected}`,
      );
    }
    expected += 1;
  }
}

/**
 * Brings `db` up to the newest migration. Throws `SchemaTooNewError` without
 * touching a database newer than the code, and `MigrationError` (closing the
 * handle) after restoring the backup when a step or the integrity check fails.
 */
export function migrateDatabase(
  db: Database.Database,
  databasePath: string,
  options: MigrationOptions = {},
): MigrationResult {
  const all = [...(options.migrations ?? MIGRATIONS)].sort((a, b) => a.version - b.version);
  const target = all.length === 0 ? 0 : all[all.length - 1].version;
  const current = readVersion(db);

  if (current > target) {
    throw new SchemaTooNewError(current, target);
  }
  if (current === target) {
    return { from: current, to: target, backup: null };
  }

  const pending = all.filter((step) => step.version > current);
  try {
    checkContiguous(pending, current);
  } catch (error) {
    throw new MigrationError(
      `Не удалось обновить базу данных: в списке миграций пропущен шаг (${(error as Error).message}).`,
      null,
      false,
      { cause: error },
    );
  }

  let backup: string | null = null;
  if (hasUserTables(db)) {
    try {
      backup = writeBackup(db, databasePath, current, target, options.now ?? new Date());
    } catch (error) {
      closeQuietly(db);
      throw new MigrationError(
        "Не удалось сохранить резервную копию перед обновлением базы данных. " +
          "База данных не изменялась.",
        null,
        false,
        { cause: error },
      );
    }
  }

  try {
    for (const step of pending) {
      // BEGIN IMMEDIATE takes the write lock first, so a second process opening
      // the same file waits and then sees the version already moved ahead.
      const run = db.transaction(() => {
        const locked = readVersion(db);
        if (locked >= step.version) return;
        if (locked !== step.version - 1) {
          throw new Error(
            `database is at schema version ${locked}, cannot apply ${step.version} (${step.name})`,
          );
        }
        step.up(db);
        db.pragma(`user_version = ${step.version}`);
      });
      run.immediate();
    }

    const check = options.integrityCheck ?? defaultIntegrityCheck;
    const integrity = check(db);
    if (integrity !== "ok") {
      throw new Error(`проверка целостности базы данных не пройдена: ${integrity}`);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (backup !== null) {
      try {
        restoreBackup(db, databasePath, backup);
      } catch (restoreError) {
        // The database file is still at its last committed step; report where
        // the copy sits so nothing is lost if putting it back failed.
        closeQuietly(db);
        throw new MigrationError(
          `Не удалось обновить базу данных (${reason}) и не удалось вернуть резервную ` +
            `копию автоматически. Копия сохранена: ${backup}`,
          backup,
          false,
          { cause: restoreError },
        );
      }
      throw new MigrationError(
        `Не удалось обновить базу данных (${reason}). Данные сохранены в состоянии до ` +
          `обновления; резервная копия: ${backup}`,
        backup,
        true,
        { cause: error },
      );
    }
    closeQuietly(db);
    throw new MigrationError(
      `Не удалось обновить базу данных (${reason}).`,
      backup,
      false,
      { cause: error },
    );
  }

  return { from: current, to: target, backup };
}
