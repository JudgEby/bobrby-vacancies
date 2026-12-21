import { MigrationError, SchemaTooNewError, backupFileName } from "../../core/domain/migrations";
import type { StoragePort } from "../../core/ports/storage";
import { SCHEMA_SQL } from "../../lib/schema";
import type { SqlDriver } from "./sql-driver";

/**
 * The Android face of the desktop migration rule (`lib/migrations.ts`): the
 * same version numbers, the same baseline DDL, a `VACUUM INTO` copy under
 * `<database dir>/backups/` before a database that already holds tables is
 * changed, and putting that copy back when a step or the integrity check fails.
 */
export interface CapacitorMigration {
  version: number;
  name: string;
  up(driver: SqlDriver): Promise<void>;
}

export interface CapacitorMigrationOptions {
  migrations?: CapacitorMigration[];
  now?: Date;
  integrityCheck?: (driver: SqlDriver) => Promise<string>;
}

export interface CapacitorMigrationResult {
  from: number;
  to: number;
  backup: string | null;
}

/** The columns earlier ad-hoc schema updates added to `action_log` (see `lib/schema.ts`). */
async function migrateLegacyColumns(driver: SqlDriver): Promise<void> {
  const columns = await driver.query("PRAGMA table_info(action_log)");
  const has = (column: string): boolean => columns.some((entry) => entry.name === column);
  if (!has("batch")) await driver.exec("ALTER TABLE action_log ADD COLUMN batch TEXT");
  if (!has("tag_id")) await driver.exec("ALTER TABLE action_log ADD COLUMN tag_id INTEGER");
  if (!has("tag_json")) await driver.exec("ALTER TABLE action_log ADD COLUMN tag_json TEXT");
  await driver.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_action_tag ON action_log(tag_id)
       WHERE tag_id IS NOT NULL`,
  );
}

/** Mirrors `MIGRATIONS` in `lib/migrations.ts`: version 1 is the baseline schema. */
export const CAPACITOR_MIGRATIONS: CapacitorMigration[] = [
  {
    version: 1,
    name: "baseline",
    async up(driver) {
      await driver.exec(SCHEMA_SQL);
      await migrateLegacyColumns(driver);
    },
  },
  {
    version: 2,
    name: "device-sync",
    async up(driver) {
      await driver.exec("ALTER TABLE tags ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
      await driver.exec("UPDATE tags SET updated_at = created_at WHERE updated_at = ''");
      await driver.exec(`CREATE TABLE sync_tombstones (
        entity TEXT NOT NULL, key TEXT NOT NULL, deleted_at TEXT NOT NULL,
        PRIMARY KEY (entity, key))`);
      await driver.exec(`CREATE TABLE sync_devices (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL,
        token_hash TEXT, created_at TEXT NOT NULL, last_sync_at TEXT)`);
    },
  },
];

/** Same number as the desktop `SCHEMA_VERSION`; a test pins the two together. */
export const CAPACITOR_SCHEMA_VERSION =
  CAPACITOR_MIGRATIONS[CAPACITOR_MIGRATIONS.length - 1].version;

async function readVersion(driver: SqlDriver): Promise<number> {
  const rows = await driver.query("PRAGMA user_version");
  return Number(rows[0]?.user_version ?? 0);
}

async function hasUserTables(driver: SqlDriver): Promise<boolean> {
  const rows = await driver.query(
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  return Number(rows[0]?.n ?? 0) > 0;
}

function directoryOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut === -1 ? "." : path.slice(0, cut);
}

function joinPath(directory: string, child: string): string {
  if (directory.endsWith("/") || directory.endsWith("\\")) return `${directory}${child}`;
  const separator = directory.includes("\\") && !directory.includes("/") ? "\\" : "/";
  return `${directory}${separator}${child}`;
}

function suffixName(name: string, suffix: string): string {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot) : "";
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return `${stem}-${suffix}${ext}`;
}

async function uniqueBackupPath(storage: StoragePort, base: string): Promise<string> {
  let target = base;
  for (let suffix = 2; await storage.exists(target); suffix += 1) {
    target = suffixName(base, String(suffix));
  }
  return target;
}

async function defaultIntegrityCheck(driver: SqlDriver): Promise<string> {
  const rows = await driver.query("PRAGMA integrity_check");
  const row = rows[0];
  if (row === undefined) return "";
  return String(Object.values(row)[0] ?? "");
}

function checkContiguous(migrations: CapacitorMigration[], after: number): void {
  let expected = after + 1;
  for (const step of migrations) {
    if (step.version !== expected) {
      throw new Error(`migration ${step.name} has version ${step.version}; expected ${expected}`);
    }
    expected += 1;
  }
}

/**
 * Brings the database up to the newest migration. Throws `SchemaTooNewError`
 * without touching a database newer than the code, and `MigrationError` after
 * restoring the pre-change copy when a step or the integrity check fails.
 */
export async function migrateCapacitorDatabase(
  driver: SqlDriver,
  storage: StoragePort,
  options: CapacitorMigrationOptions = {},
): Promise<CapacitorMigrationResult> {
  const all = [...(options.migrations ?? CAPACITOR_MIGRATIONS)].sort(
    (a, b) => a.version - b.version,
  );
  const target = all.length === 0 ? 0 : all[all.length - 1].version;
  const current = await readVersion(driver);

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

  const databasePath = await storage.databasePath();
  let backup: string | null = null;
  if (await hasUserTables(driver)) {
    try {
      const folder = await storage.ensureDir(joinPath(directoryOf(databasePath), "backups"));
      const named = joinPath(folder, backupFileName(databasePath, current, target, options.now ?? new Date()));
      const path = await uniqueBackupPath(storage, named);
      await driver.run("VACUUM INTO ?", [path]);
      backup = path;
    } catch (error) {
      try {
        await driver.close();
      } catch {
        // The driver is being discarded with the failure.
      }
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
      await driver.begin();
      try {
        const locked = await readVersion(driver);
        if (locked < step.version) {
          if (locked !== step.version - 1) {
            throw new Error(
              `database is at schema version ${locked}, cannot apply ${step.version} (${step.name})`,
            );
          }
          await step.up(driver);
          await driver.run(`PRAGMA user_version = ${step.version}`);
        }
        await driver.commit();
      } catch (error) {
        try {
          await driver.rollback();
        } catch {
          // A failed rollback must not hide the original error.
        }
        throw error;
      }
    }

    const check = options.integrityCheck ?? defaultIntegrityCheck;
    const integrity = await check(driver);
    if (integrity !== "ok") {
      throw new Error(`проверка целостности базы данных не пройдена: ${integrity}`);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (backup !== null) {
      try {
        await driver.close();
        await storage.restore(backup, databasePath);
        await driver.open();
      } catch (restoreError) {
        try {
          await driver.close();
        } catch {
          // The handle is being discarded with the failure.
        }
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
    try {
      await driver.close();
    } catch {
      // The handle is being discarded with the failure.
    }
    throw new MigrationError(
      `Не удалось обновить базу данных (${reason}).`,
      backup,
      false,
      { cause: error },
    );
  }

  return { from: current, to: target, backup };
}
