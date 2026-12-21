import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { base64ToBytes, bytesOf, bytesToBase64 } from "../adapters/capacitor/bytes";
import {
  CAPACITOR_MIGRATIONS,
  migrateCapacitorDatabase,
  type CapacitorMigration,
} from "../adapters/capacitor/migrations";
import { createPluginDriver } from "../adapters/capacitor/plugin-driver";
import { MigrationError, SchemaTooNewError, backupFileName } from "../core/domain/migrations";
import { openDatabase } from "../lib/db";
import { SCHEMA_VERSION } from "../lib/migrations";
import { createNodeDriver, type NodeDriver } from "./helpers/sqlite-node-driver";
import { createTempStorage } from "./helpers/temp-storage";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const NOW = new Date("2026-12-19T12:00:00.000Z");

const opened: NodeDriver[] = [];
const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-cap-migrate-"));
  dirs.push(dir);
  return dir;
}

function open(): { driver: NodeDriver; file: string; dir: string } {
  const dir = tempDir();
  const file = join(dir, "databases", "app.db");
  mkdirSync(dirname(file), { recursive: true });
  const driver = createNodeDriver(file);
  opened.push(driver);
  return { driver, file, dir };
}

afterEach(() => {
  while (opened.length > 0) opened.pop()?.dispose();
  while (dirs.length > 0) {
    const dir = dirs.pop() as string;
    rmSync(dir, { recursive: true, force: true });
  }
});

async function userVersion(driver: NodeDriver): Promise<number> {
  const rows = await driver.query("PRAGMA user_version");
  return Number(rows[0]?.user_version ?? -1);
}

describe("capacitor migrations", () => {
  it("brings a fresh database to the desktop schema without a backup", async () => {
    const { driver, file, dir } = open();
    const storage = createTempStorage(file);
    const result = await migrateCapacitorDatabase(driver, storage, { now: NOW });

    expect(result).toEqual({ from: 0, to: 2, backup: null });
    expect(await userVersion(driver)).toBe(2);
    expect(CAPACITOR_MIGRATIONS.at(-1)?.version).toBe(SCHEMA_VERSION);
    expect(existsSync(join(dir, "databases", "backups"))).toBe(false);

    const desktopFile = join(tempDir(), "desktop.db");
    const desktop = openDatabase(desktopFile);
    try {
      const schemaSql =
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name";
      expect(await driver.query(schemaSql)).toEqual(
        desktop.prepare(schemaSql).all() as Record<string, unknown>[],
      );
      expect(desktop.pragma("user_version", { simple: true })).toBe(await userVersion(driver));
    } finally {
      desktop.close();
    }
  });

  it("backs up a database that holds tables and keeps its rows", async () => {
    const { driver, dir, file } = open();
    driver.raw.exec(`
      CREATE TABLE vacancy_placeholder (id INTEGER PRIMARY KEY, title TEXT);
      INSERT INTO vacancy_placeholder (id, title) VALUES (1, 'keep me');
      CREATE TABLE action_log (
        id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, action TEXT NOT NULL,
        vacancy_id INTEGER, unp TEXT, title TEXT NOT NULL, company TEXT,
        prev_status TEXT, next_status TEXT
      );
      INSERT INTO action_log (id, created_at, action, title)
        VALUES (1, '2026-12-01T10:00:00.000Z', 'status', 'Старая запись');
    `);
    const storage = createTempStorage(file);
    const result = await migrateCapacitorDatabase(driver, storage, { now: NOW });

    const expectedName = backupFileName(file, 0, SCHEMA_VERSION, NOW);
    expect(result.backup).toBe(join(dir, "databases", "backups", expectedName));
    expect(readdirSync(join(dir, "databases", "backups"))).toEqual([expectedName]);
    expect(await userVersion(driver)).toBe(2);

    const columns = (await driver.query("PRAGMA table_info(action_log)")).map((row) => row.name);
    expect(columns).toEqual(expect.arrayContaining(["batch", "tag_id", "tag_json"]));
    const indexes = (await driver.query("PRAGMA index_list(action_log)")).map((row) => row.name);
    expect(indexes).toContain("idx_action_tag");
    const rows = await driver.query("SELECT title FROM action_log");
    expect(rows).toEqual([{ title: "Старая запись" }]);
    const placeholder = await driver.query("SELECT title FROM vacancy_placeholder");
    expect(placeholder).toEqual([{ title: "keep me" }]);
  });

  it("puts the backup back and reports the failure when a step throws", async () => {
    const { driver, file, dir } = open();
    driver.raw.exec(`
      CREATE TABLE action_log (
        id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, action TEXT NOT NULL,
        vacancy_id INTEGER, unp TEXT, title TEXT NOT NULL, company TEXT,
        prev_status TEXT, next_status TEXT
      );
      INSERT INTO action_log (id, created_at, action, title)
        VALUES (1, '2026-12-01T10:00:00.000Z', 'status', 'До обновления');
    `);
    const failing: CapacitorMigration[] = [
      {
        version: 1,
        name: "boom",
        async up(active) {
          await active.exec("ALTER TABLE action_log ADD COLUMN batch TEXT");
          throw new Error("boom");
        },
      },
    ];

    const error = await migrateCapacitorDatabase(driver, createTempStorage(file), {
      migrations: failing,
      now: NOW,
    }).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(MigrationError);
    const failure = error as MigrationError;
    expect(failure.restored).toBe(true);
    expect(failure.backupPath).toBe(
      join(dir, "databases", "backups", backupFileName(file, 0, 1, NOW)),
    );
    expect(failure.message).toContain("резервная копия");

    driver.dispose();
    const reopened = createNodeDriver(file);
    opened.push(reopened);
    expect(await userVersion(reopened)).toBe(0);
    const columns = (await reopened.query("PRAGMA table_info(action_log)")).map((row) => row.name);
    expect(columns).not.toContain("batch");
    expect(await reopened.query("SELECT title FROM action_log")).toEqual([
      { title: "До обновления" },
    ]);
  });

  it("refuses a database newer than the code without touching it", async () => {
    const { driver, file } = open();
    driver.raw.exec("PRAGMA user_version = 99");
    driver.raw.exec("CREATE TABLE future_table (id INTEGER PRIMARY KEY)");

    const error = await migrateCapacitorDatabase(driver, createTempStorage(file), {
      now: NOW,
    }).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(SchemaTooNewError);
    expect(await userVersion(driver)).toBe(99);
    expect(await driver.query("SELECT name FROM sqlite_master WHERE name = 'future_table'")).toEqual(
      [{ name: "future_table" }],
    );
  });

  it("restores the backup when the integrity check fails", async () => {
    const { driver, file } = open();
    driver.raw.exec("CREATE TABLE placeholder (id INTEGER PRIMARY KEY)");
    driver.raw.exec("INSERT INTO placeholder (id) VALUES (4)");

    const error = await migrateCapacitorDatabase(driver, createTempStorage(file), {
      now: NOW,
      integrityCheck: async () => "corrupt",
    }).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).restored).toBe(true);
    expect((error as MigrationError).message).toContain("проверка целостности");
    driver.dispose();
    const reopened = createNodeDriver(file);
    opened.push(reopened);
    expect(await userVersion(reopened)).toBe(0);
    expect(await reopened.query("SELECT id FROM placeholder")).toEqual([{ id: 4 }]);
  });

  it("version 2 adds the sync tables and fills tags.updated_at from created_at", async () => {
    const { driver, file } = open();
    const storage = createTempStorage(file);
    const first = await migrateCapacitorDatabase(driver, storage, {
      migrations: CAPACITOR_MIGRATIONS.slice(0, 1),
      now: NOW,
    });
    expect(first.to).toBe(1);
    await driver.run(
      "INSERT INTO tags (name, name_key, color, created_at) VALUES ('Доставка','доставка','blue','2026-12-01T10:00:00.000Z')",
    );
    const second = await migrateCapacitorDatabase(driver, storage, { now: NOW });
    expect(second.from).toBe(1);
    expect(second.to).toBe(SCHEMA_VERSION);
    expect(await userVersion(driver)).toBe(2);
    expect(await driver.query("SELECT updated_at FROM tags WHERE name_key = 'доставка'")).toEqual([
      { updated_at: "2026-12-01T10:00:00.000Z" },
    ]);
    const tables = (await driver.query("SELECT name FROM sqlite_master WHERE type = 'table'")).map(
      (row) => row.name,
    );
    expect(tables).toEqual(expect.arrayContaining(["sync_tombstones", "sync_devices"]));
  });

  it("rejects a gap in the migration list", async () => {
    const { driver, file } = open();
    const gap: CapacitorMigration[] = [
      { version: 2, name: "second", async up() {} },
    ];
    const error = await migrateCapacitorDatabase(driver, createTempStorage(file), {
      migrations: gap,
    }).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).message).toContain("пропущен шаг");
  });
});

describe("capacitor bytes codec", () => {
  it("round-trips base64 images and numeric BLOB arrays", () => {
    const bytes = base64ToBytes(PNG_BASE64);
    expect(bytesToBase64(bytes)).toBe(PNG_BASE64);
    const numeric = Array.from(bytes);
    const fromArray = bytesOf(numeric);
    expect(Array.from(fromArray)).toEqual(numeric);
    expect(bytesToBase64(fromArray)).toBe(PNG_BASE64);
    expect(bytesOf(bytes)).toBe(bytes);
    expect(Array.from(bytesOf(new Uint8Array([9, 8])))).toEqual([9, 8]);
  });
});

describe("plugin driver value mapping", () => {
  it("runs outside plugin transactions and encodes blobs as Buffer objects", async () => {
    const calls: Record<string, unknown[]> = {
      run: [],
      query: [],
      execute: [],
    };
    const fake = {
      async run(statement: string, values?: unknown[], transaction?: boolean, returnMode?: string) {
        calls.run.push([statement, values, transaction, returnMode]);
        return { changes: { changes: 3, lastId: 7 } };
      },
      async query(statement: string, values?: unknown[], isSQL92?: boolean) {
        calls.query.push([statement, values, isSQL92]);
        return { values: [{ id: 1, bytes: [1, 2, 3] }] };
      },
      async execute(statements: string, transaction?: boolean) {
        calls.execute.push([statements, transaction]);
        return { changes: { changes: 0 } };
      },
      async beginTransaction() {
        calls.begin = [];
        return { changes: { changes: 0 } };
      },
      async commitTransaction() {
        calls.commit = [];
        return { changes: { changes: 0 } };
      },
      async rollbackTransaction() {
        calls.rollback = [];
        return { changes: { changes: 0 } };
      },
      async close() {
        calls.close = [];
      },
      async open() {
        calls.open = [];
      },
    };
    const driver = createPluginDriver(fake);

    const result = await driver.run("UPDATE t SET b = ?, s = ?", [new Uint8Array([1, 2]), "x"]);
    expect(result).toEqual({ changes: 3, lastId: 7 });
    expect(calls.run[0]).toEqual([
      "UPDATE t SET b = ?, s = ?",
      [{ type: "Buffer", data: [1, 2] }, "x"],
      false,
      "no",
    ]);

    expect(await driver.query("SELECT id, bytes FROM t")).toEqual([
      { id: 1, bytes: [1, 2, 3] },
    ]);
    expect(calls.query[0]).toEqual(["SELECT id, bytes FROM t", [], false]);

    await driver.exec("CREATE TABLE a (id INTEGER); CREATE TABLE b (id INTEGER);");
    expect(calls.execute[0]).toEqual([
      "CREATE TABLE a (id INTEGER); CREATE TABLE b (id INTEGER);",
      false,
    ]);

    await driver.begin();
    await driver.commit();
    await driver.rollback();
    await driver.close();
    await driver.open();
    expect(calls.begin).toEqual([]);
    expect(calls.commit).toEqual([]);
    expect(calls.rollback).toEqual([]);
    expect(calls.close).toEqual([]);
    expect(calls.open).toEqual([]);
  });
});
