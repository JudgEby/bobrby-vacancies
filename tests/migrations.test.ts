import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase } from "../lib/db";
import {
  MIGRATIONS,
  MigrationError,
  SCHEMA_VERSION,
  SchemaTooNewError,
  migrateDatabase,
  type Migration,
} from "../lib/migrations";

let dir: string;
let file: string;
let backups: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-migrate-"));
  file = join(dir, "app.db");
  backups = join(dir, "backups");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function version(db: Database.Database): number {
  return db.pragma("user_version", { simple: true }) as number;
}

function backupNames(): string[] {
  return existsSync(backups) ? readdirSync(backups).sort() : [];
}

/** A database file of the pre-versioning era: tables, rows, no user_version. */
function createLegacyDatabase(): void {
  const db = new Database(file);
  db.exec(`CREATE TABLE action_log (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, action TEXT NOT NULL,
    vacancy_id INTEGER, unp TEXT, title TEXT NOT NULL, company TEXT,
    prev_status TEXT, next_status TEXT)`);
  db.prepare(
    `INSERT INTO action_log (created_at, action, title, prev_status, next_status)
     VALUES ('2026-12-01T10:00:00.000Z', 'status', 'Продавец', 'none', 'favorite')`,
  ).run();
  db.close();
}

/** A synthetic database at schema version 1 to exercise a long chain of future steps. */
function createVersionOneDatabase(value: string): void {
  const db = new Database(file);
  db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
  db.prepare("INSERT INTO notes (text) VALUES (?)").run(value);
  db.pragma("user_version = 1");
  db.close();
}

describe("fresh and current databases", () => {
  it("gives a fresh database the latest version and makes no backup", () => {
    const db = openDatabase(file);
    expect(version(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
    db.close();
    expect(existsSync(backups)).toBe(false);
  });

  it("leaves an already current database alone on the next open", () => {
    openDatabase(file).close();
    const db = openDatabase(file);
    expect(version(db)).toBe(SCHEMA_VERSION);
    db.close();
    expect(backupNames()).toEqual([]);
  });

  it("refuses a database newer than this program understands", () => {
    const raw = new Database(file);
    raw.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
    raw.pragma("user_version = 99");
    raw.close();

    expect(() => openDatabase(file)).toThrow(SchemaTooNewError);
    try {
      openDatabase(file);
    } catch (error) {
      expect(error).toBeInstanceOf(SchemaTooNewError);
      expect((error as Error).message).toMatch(/более новой версией/);
      expect((error as SchemaTooNewError).found).toBe(99);
      expect((error as SchemaTooNewError).supported).toBe(SCHEMA_VERSION);
    }

    const check = new Database(file);
    expect(version(check)).toBe(99);
    check.close();
    expect(backupNames()).toEqual([]);
  });
});

describe("legacy databases", () => {
  it("brings a pre-versioning database to the current version with a backup of the original", () => {
    createLegacyDatabase();
    const db = openDatabase(file);

    expect(version(db)).toBe(SCHEMA_VERSION);
    const columns = db.prepare("PRAGMA table_info(action_log)").all() as { name: string }[];
    expect(columns.map((column) => column.name)).toEqual(
      expect.arrayContaining(["batch", "tag_id", "tag_json"]),
    );
    expect(db.prepare("SELECT COUNT(*) AS n FROM action_log").get()).toEqual({ n: 1 });
    db.close();

    const names = backupNames();
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(new RegExp(`^app-v0-to-v${SCHEMA_VERSION}-.*\\.db$`));

    const backup = new Database(join(backups, names[0]), { readonly: true });
    const oldColumns = backup.prepare("PRAGMA table_info(action_log)").all() as { name: string }[];
    expect(oldColumns.map((column) => column.name)).not.toContain("tag_id");
    expect(backup.prepare("SELECT COUNT(*) AS n FROM action_log").get()).toEqual({ n: 1 });
    expect(version(backup)).toBe(0);
    backup.close();
  });

  it("creates no second backup when the migrated database is opened again", () => {
    createLegacyDatabase();
    openDatabase(file).close();
    openDatabase(file).close();
    expect(backupNames()).toHaveLength(1);
  });
});

describe("future migration chains", () => {
  it("applies every pending step in order and records the final version", () => {
    createVersionOneDatabase("keep me");
    const applied: number[] = [];
    const steps: Migration[] = [
      { version: 1, name: "v1", up: () => applied.push(1) },
      {
        version: 2,
        name: "add tags column",
        up(db) {
          applied.push(2);
          db.exec("ALTER TABLE notes ADD COLUMN tag TEXT");
        },
      },
      {
        version: 3,
        name: "rename column",
        up(db) {
          applied.push(3);
          db.exec("ALTER TABLE notes RENAME COLUMN tag TO label");
        },
      },
      {
        version: 4,
        name: "backfill",
        up(db) {
          applied.push(4);
          db.prepare("UPDATE notes SET label = 'general'").run();
        },
      },
    ];

    const db = new Database(file);
    const result = migrateDatabase(db, file, { migrations: steps });
    expect(applied).toEqual([2, 3, 4]);
    expect(result).toMatchObject({ from: 1, to: 4 });
    expect(version(db)).toBe(4);
    expect(db.prepare("SELECT text, label FROM notes").get()).toEqual({
      text: "keep me",
      label: "general",
    });
    db.close();

    expect(result.backup).not.toBeNull();
    expect(backupNames()).toHaveLength(1);
    expect(backupNames()[0]).toMatch(/^app-v1-to-v4-.*\.db$/);

    // The backup holds the database exactly as it was before the chain ran.
    const backup = new Database(result.backup as string, { readonly: true });
    expect(version(backup)).toBe(1);
    const columns = backup.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    expect(columns.map((column) => column.name)).toEqual(["id", "text"]);
    backup.close();
  });

  it("does nothing when the database already matches the newest step", () => {
    createVersionOneDatabase("x");
    const db = new Database(file);
    const called: number[] = [];
    const result = migrateDatabase(db, file, {
      migrations: [{ version: 1, name: "v1", up: () => called.push(1) }],
    });
    expect(called).toEqual([]);
    expect(version(db)).toBe(1);
    expect(result).toMatchObject({ from: 1, to: 1, backup: null });
    db.close();
    expect(backupNames()).toEqual([]);
  });

  it("rolls back to the backup when a step fails and leaves the original data", () => {
    createVersionOneDatabase("precious");
    const steps: Migration[] = [
      {
        version: 2,
        name: "good step",
        up(db) {
          db.exec("CREATE TABLE extra (x TEXT); INSERT INTO extra VALUES ('halfway')");
        },
      },
      {
        version: 3,
        name: "broken step",
        up() {
          throw new Error("boom");
        },
      },
    ];

    const db = new Database(file);
    let caught: unknown;
    try {
      migrateDatabase(db, file, { migrations: steps });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MigrationError);
    const failure = caught as MigrationError;
    expect(failure.backupPath).not.toBeNull();
    expect(existsSync(failure.backupPath as string)).toBe(true);
    expect(failure.message).toMatch(/данные сохранены/i);

    const reopened = new Database(file);
    expect(version(reopened)).toBe(1);
    expect(reopened.prepare("SELECT text FROM notes").get()).toEqual({ text: "precious" });
    const tables = reopened
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'extra'")
      .all();
    expect(tables).toEqual([]);
    reopened.close();
  });

  it("does not start migrating when the backup cannot be written", () => {
    createVersionOneDatabase("safe");
    // A plain file where the backups folder must be makes the backup impossible.
    writeFileSync(backups, "not a folder");
    const db = new Database(file);
    const called: number[] = [];
    expect(() =>
      migrateDatabase(db, file, {
        migrations: [
          { version: 1, name: "v1", up: () => called.push(1) },
          {
            version: 2,
            name: "add",
            up(inner) {
              called.push(2);
              inner.exec("ALTER TABLE notes ADD COLUMN tag TEXT");
            },
          },
        ],
      }),
    ).toThrow(MigrationError);
    expect(called).toEqual([]);
    db.close();

    const reopened = new Database(file);
    expect(version(reopened)).toBe(1);
    const columns = reopened.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    expect(columns.map((column) => column.name)).toEqual(["id", "text"]);
    reopened.close();
  });

  it("restores the backup when the post-migration integrity check fails", () => {
    createVersionOneDatabase("intact");
    const db = new Database(file);
    let caught: unknown;
    try {
      migrateDatabase(db, file, {
        migrations: [
          { version: 1, name: "v1", up: () => {} },
          { version: 2, name: "add", up: (inner) => inner.exec("ALTER TABLE notes ADD COLUMN tag TEXT") },
        ],
        integrityCheck: () => "page 1 is broken",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MigrationError);
    expect((caught as Error).message).toMatch(/целостност/i);

    const reopened = new Database(file);
    expect(version(reopened)).toBe(1);
    const columns = reopened.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    expect(columns.map((column) => column.name)).toEqual(["id", "text"]);
    expect(reopened.prepare("SELECT text FROM notes").get()).toEqual({ text: "intact" });
    reopened.close();
  });

  it("ships a baseline first step that matches the current schema", () => {
    expect(MIGRATIONS[0].version).toBe(1);
    expect(SCHEMA_VERSION).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);
    for (let index = 1; index < MIGRATIONS.length; index += 1) {
      expect(MIGRATIONS[index].version).toBe(MIGRATIONS[index - 1].version + 1);
    }
  });
});

describe("device-sync schema (version 2)", () => {
  function tableNames(db: Database.Database): string[] {
    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as { name: string }[];
    return rows.map((row) => row.name);
  }

  it("version 2 adds the sync tables and fills tags.updated_at from created_at", () => {
    const db = openDatabase(file, { migrations: MIGRATIONS.slice(0, 1) });
    db.prepare(
      "INSERT INTO tags (name, name_key, color, created_at) VALUES ('Доставка','доставка','blue','2026-12-01T10:00:00.000Z')",
    ).run();
    const result = migrateDatabase(db, file);
    expect(result.from).toBe(1);
    expect(result.to).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(2);
    expect(db.pragma("user_version", { simple: true })).toBe(2);
    expect(
      db.prepare("SELECT updated_at FROM tags WHERE name_key = 'доставка'").get(),
    ).toEqual({ updated_at: "2026-12-01T10:00:00.000Z" });
    expect(tableNames(db)).toEqual(expect.arrayContaining(["sync_tombstones", "sync_devices"]));
    const deviceColumns = (db.prepare("PRAGMA table_info(sync_devices)").all() as { name: string }[]).map(
      (column) => column.name,
    );
    expect(deviceColumns).toEqual([
      "id",
      "name",
      "platform",
      "token_hash",
      "created_at",
      "last_sync_at",
    ]);
    const tombstoneColumns = (
      db.prepare("PRAGMA table_info(sync_tombstones)").all() as { name: string }[]
    ).map((column) => column.name);
    expect(tombstoneColumns).toEqual(["entity", "key", "deleted_at"]);
    db.close();
  });

  it("a fresh database walks to version 2 with no backup and a filled tag timestamp default", () => {
    const db = openDatabase(file);
    expect(db.pragma("user_version", { simple: true })).toBe(2);
    db.prepare(
      "INSERT INTO tags (name, name_key, color, created_at) VALUES ('Склад','склад','green','2026-12-02T10:00:00.000Z')",
    ).run();
    expect(db.prepare("SELECT updated_at FROM tags WHERE name_key = 'склад'").get()).toEqual({
      updated_at: "",
    });
    db.close();
    expect(existsSync(backups)).toBe(false);
  });
});
