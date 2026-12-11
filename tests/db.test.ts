import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openDatabase, resolveDataDir, resolveDatabasePath } from "../lib/db";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-db-"));
  file = join(dir, "app.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("openDatabase", () => {
  it("creates every table of the agreed schema", () => {
    const db = openDatabase(file);
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(names).toEqual(
      expect.arrayContaining([
        "employer_hidden",
        "ocr_cache",
        "sync_runs",
        "vacancies",
        "vacancy_contacts",
        "vacancy_state",
      ]),
    );
    db.close();
  });

  it("enables WAL and foreign keys", () => {
    const db = openDatabase(file);
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    db.close();
  });

  it("rejects a contact row that points at no vacancy", () => {
    const db = openDatabase(file);
    expect(() =>
      db
        .prepare(
          "INSERT INTO vacancy_contacts (vacancy_id, kind, image_hash) VALUES (?, ?, ?)",
        )
        .run(999, "phone", "abc"),
    ).toThrow(/FOREIGN KEY/);
    db.close();
  });

  it("keeps data when the same file is opened again", () => {
    const first = openDatabase(file);
    first
      .prepare("INSERT INTO employer_hidden (unp, company, created_at) VALUES (?, ?, ?)")
      .run("100000000", "ООО Тест", "2026-12-09T10:00:00.000Z");
    first.close();

    const second = openDatabase(file);
    const row = second
      .prepare("SELECT company FROM employer_hidden WHERE unp = ?")
      .get("100000000") as { company: string };
    expect(row.company).toBe("ООО Тест");
    second.close();
  });

  it("adds the batch column to a database that predates it and keeps its rows", () => {
    const old = new Database(file);
    old.exec(`CREATE TABLE action_log (
      id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, action TEXT NOT NULL,
      vacancy_id INTEGER, unp TEXT, title TEXT NOT NULL, company TEXT,
      prev_status TEXT, next_status TEXT)`);
    old
      .prepare(
        `INSERT INTO action_log (created_at, action, title, prev_status, next_status)
         VALUES ('2026-12-01T10:00:00.000Z', 'status', 'Продавец', 'none', 'favorite')`,
      )
      .run();
    old.close();

    const migrated = openDatabase(file);
    const columns = migrated.prepare("PRAGMA table_info(action_log)").all() as { name: string }[];
    expect(columns.map((column) => column.name)).toContain("batch");
    expect(migrated.prepare("SELECT COUNT(*) AS n FROM action_log").get()).toEqual({ n: 1 });
    migrated.close();

    // Opening the migrated file again must be harmless.
    expect(() => openDatabase(file).close()).not.toThrow();
  });
});

describe("resolveDatabasePath", () => {
  it("defaults to data/app.db", () => {
    const saved = process.env.BOBRBY_DB_PATH;
    delete process.env.BOBRBY_DB_PATH;
    expect(resolveDatabasePath()).toBe(join(process.cwd(), "data", "app.db"));
    if (saved !== undefined) process.env.BOBRBY_DB_PATH = saved;
  });

  it("honours BOBRBY_DB_PATH", () => {
    const saved = process.env.BOBRBY_DB_PATH;
    process.env.BOBRBY_DB_PATH = join(dir, "custom.db");
    expect(resolveDatabasePath()).toBe(join(dir, "custom.db"));
    if (saved === undefined) delete process.env.BOBRBY_DB_PATH;
    else process.env.BOBRBY_DB_PATH = saved;
  });

  it("puts the database inside BOBRBY_DATA_DIR", () => {
    expect(resolveDatabasePath({ BOBRBY_DATA_DIR: join(dir, "profile") })).toBe(
      join(dir, "profile", "app.db"),
    );
  });

  it("still lets BOBRBY_DB_PATH win over BOBRBY_DATA_DIR", () => {
    expect(
      resolveDatabasePath({
        BOBRBY_DATA_DIR: join(dir, "profile"),
        BOBRBY_DB_PATH: join(dir, "custom.db"),
      }),
    ).toBe(join(dir, "custom.db"));
  });
});

describe("resolveDataDir", () => {
  it("defaults to the data folder under the working directory", () => {
    expect(resolveDataDir({})).toBe(join(process.cwd(), "data"));
  });

  it("honours BOBRBY_DATA_DIR", () => {
    expect(resolveDataDir({ BOBRBY_DATA_DIR: join(dir, "profile") })).toBe(
      join(dir, "profile"),
    );
  });
});
