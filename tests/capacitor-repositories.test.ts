import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { applyStateCommand } from "../core/use-cases/state-commands";
import { undoAction } from "../core/use-cases/undo";
import { migrateCapacitorDatabase } from "../adapters/capacitor/migrations";
import { createCapacitorRepositories } from "../adapters/capacitor/repositories";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import { prepareVacancy } from "../core/domain/cards";
import { TagNameTakenError, UnknownVacancyError } from "../core/domain/errors";
import type { Repositories } from "../core/ports/repositories";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";
import { runRepositoryContractTests } from "./helpers/repository-contract";
import { createNodeDriver, type NodeDriver } from "./helpers/sqlite-node-driver";
import { createTempStorage } from "./helpers/temp-storage";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_2_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const phoneImage = {
  kind: "phone" as const,
  operator: "velcom",
  src: `data: image/png;base64,${PNG_BASE64}`,
  base64: PNG_BASE64,
};
const emailLink = {
  kind: "email" as const,
  operator: null,
  src: "https://bobr.by/static/mail.png",
  base64: null,
};
const secondPhone = {
  kind: "phone" as const,
  operator: "mts",
  src: `data: image/png;base64,${PNG_2_BASE64}`,
  base64: PNG_2_BASE64,
};

const sha256Hex = async (input: string | Uint8Array): Promise<string> =>
  createHash("sha256")
    .update(typeof input === "string" ? input : Buffer.from(input))
    .digest("hex");

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

runRepositoryContractTests("capacitor repositories", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-cap-repo-"));
  const file = join(dir, "databases", "app.db");
  mkdirSync(join(dir, "databases"), { recursive: true });
  const driver = createNodeDriver(file);
  await migrateCapacitorDatabase(driver, createTempStorage(file));
  return {
    repos: createCapacitorRepositories(driver),
    close: () => {
      driver.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
});

async function openCapacitor(): Promise<{ repos: Repositories; driver: NodeDriver }> {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-cap-parity-"));
  const file = join(dir, "databases", "app.db");
  mkdirSync(join(dir, "databases"), { recursive: true });
  const driver = createNodeDriver(file);
  await migrateCapacitorDatabase(driver, createTempStorage(file));
  cleanups.push(() => {
    driver.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  return { repos: createCapacitorRepositories(driver), driver };
}

const TABLES: Record<string, string> = {
  vacancies: "SELECT * FROM vacancies ORDER BY id",
  vacancy_contacts: "SELECT * FROM vacancy_contacts ORDER BY id",
  contact_images:
    "SELECT image_hash, hex(bytes) AS bytes, created_at FROM contact_images ORDER BY image_hash",
  vacancy_state: "SELECT * FROM vacancy_state ORDER BY vacancy_id",
  employer_hidden: "SELECT * FROM employer_hidden ORDER BY unp",
  tags: "SELECT * FROM tags ORDER BY id",
  vacancy_tags: "SELECT * FROM vacancy_tags ORDER BY vacancy_id, tag_id",
  settings: "SELECT * FROM settings ORDER BY key",
  action_log: "SELECT * FROM action_log ORDER BY id",
  sync_runs: "SELECT * FROM sync_runs ORDER BY id",
  ocr_cache: "SELECT * FROM ocr_cache ORDER BY image_hash, engine",
  sync_tombstones: "SELECT * FROM sync_tombstones ORDER BY entity, key",
  sync_devices: "SELECT * FROM sync_devices ORDER BY id",
};

function dump(db: Database.Database): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const [table, sql] of Object.entries(TABLES)) {
    const rows = db.prepare(sql).all() as Record<string, unknown>[];
    // `finishSyncRun` stamps the heartbeat with the live clock, as the desktop
    // does; the two adapters finish a few milliseconds apart.
    out[table] =
      table === "sync_runs"
        ? rows.map((row) => (row.finished_at === null ? row : { ...row, heartbeat_at: "<live>" }))
        : rows;
  }
  return out;
}

async function runScript(repos: Repositories): Promise<Record<string, number>> {
  const t0 = new Date("2026-12-19T10:00:00.000Z");
  const t1 = new Date("2026-12-19T10:01:00.000Z");
  const t2 = new Date("2026-12-19T10:02:00.000Z");
  const t3 = new Date("2026-12-19T10:03:00.000Z");

  const cardA = makeCard({ externalId: "15_1", contacts: [phoneImage, emailLink, phoneImage] });
  const cardB = makeCard({
    externalId: "15_2",
    title: "Грузчик",
    unp: "200000000",
    company: "ООО Ромашка",
    contacts: [phoneImage, secondPhone],
  });
  const cardC = makeCard({ externalId: "15_3", title: "Продавец-кассир", unp: "300000000", company: "ЧТУП" });
  const a = await repos.vacancies.upsert(await prepareVacancy(cardA, sha256Hex), t0);
  const b = await repos.vacancies.upsert(await prepareVacancy(cardB, sha256Hex), t0);
  const c = await repos.vacancies.upsert(await prepareVacancy(cardC, sha256Hex), t0);
  const aChanged = await repos.vacancies.upsert(
    await prepareVacancy({ ...cardA, title: "Продавец (обновлено)" }, sha256Hex),
    t1,
  );

  await repos.state.setVacancyState(a.id, { status: "favorite", note: "позвонить" }, t1);
  await repos.state.setVacancyState(b.id, { status: "responded" }, t1);
  await repos.state.hideEmployer("200000000", "ООО Ромашка", t1);
  const unhidden = await repos.state.unhideEmployer("200000000", t1);
  await repos.state.hideEmployer("300000000", "ЧТУП", t1);

  const urgent = await repos.tags.create("  Срочно ", "red", t1);
  const delivery = await repos.tags.create("Доставка", "green", t1);
  const renamed = await repos.tags.update(urgent.id, "Срочно!", "blue", t2);
  await repos.tags.setVacancyTag(a.id, urgent.id, true, t2);
  await repos.tags.setVacancyTag(b.id, urgent.id, true, t2);
  await repos.tags.setVacancyTag(a.id, delivery.id, true, t2);
  const deleted = await repos.tags.delete(delivery.id, t2);
  const restored = await repos.tags.restore(
    { ...deleted, vacancyIds: [a.id, 999999] },
    t2,
  );

  await repos.actions.record(
    { action: "status", vacancyId: a.id, prev: "none", next: "favorite" },
    t2,
  );
  await repos.actions.record(
    {
      action: "status-batch",
      status: "responded",
      entries: [
        { vacancyId: a.id, prev: "favorite" },
        { vacancyId: b.id, prev: "none" },
      ],
    },
    t2,
  );
  await repos.actions.record(
    { action: "tag-delete", tag: { id: deleted.id, name: deleted.name, color: deleted.color }, vacancyIds: [a.id] },
    t3,
  );
  await repos.actions.record(
    { action: "hide-employer", unp: "300000000", company: "ЧТУП" },
    t3,
  );
  const chips = await repos.actions.readRecent();
  if (chips[0] !== undefined) await repos.actions.remove(chips[chips.length - 1].id);

  await repos.settings.set("auto-sync-enabled", "0", t3);
  await repos.settings.set("text-scale", "120", t3);

  const run1 = await repos.syncRuns.start(42, t0);
  await repos.syncRuns.update(run1.id, { pagesTotal: 3, pagesDone: 1, found: 10 }, t1);
  await repos.syncRuns.finish(run1.id, "ok", { archived: 1, error: null }, t2);
  const run2 = await repos.syncRuns.start(null, t3);
  await repos.syncRuns.finish(run2.id, "failed", { error: "page 2: 502" }, t3);

  const hash = (await prepareVacancy(cardA, sha256Hex)).contacts[0].imageHash;
  await repos.ocr.upsertCache({
    imageHash: hash,
    engine: "engine-x",
    kind: "phone",
    text: "read",
    valid: true,
    createdAt: t1.toISOString(),
  });
  await repos.ocr.upsertCache({
    imageHash: hash,
    engine: "engine-x",
    kind: "phone",
    text: "",
    valid: false,
    createdAt: t2.toISOString(),
  });
  await repos.ocr.applyContactText(hash, "+375291234567", "+375 29 123-45-67", true);

  return {
    a: a.id,
    b: b.id,
    c: c.id,
    aChanged: aChanged.id,
    unhidden,
    urgent: renamed.id,
    restored: restored.id,
    run1: run1.id,
  };
}

describe("capacitor adapter parity with desktop", () => {
  it("writes every table identically to the desktop adapter", async () => {
    const desktop: TestDatabase = createTestDatabase();
    cleanups.push(() => desktop.close());
    const capacitor = await openCapacitor();

    const desktopIds = await runScript(createDesktopRepositories(desktop.db));
    const capacitorIds = await runScript(capacitor.repos);
    expect(capacitorIds).toEqual(desktopIds);
    const capacitorDump = dump(capacitor.driver.raw);
    const desktopDump = dump(desktop.db);
    for (const table of Object.keys(TABLES)) {
      expect(capacitorDump[table], table).toEqual(desktopDump[table]);
    }
    expect(capacitor.driver.raw.prepare("SELECT image_hash, hex(bytes) AS bytes FROM contact_images WHERE image_hash = ?").get(
      (await prepareVacancy(makeCard({ contacts: [phoneImage] }), sha256Hex)).contacts[0].imageHash,
    )).toBeDefined();
  });

  it("returns byte-identical contact images as base64", async () => {
    const { repos } = await openCapacitor();
    const now = new Date("2026-12-19T12:00:00.000Z");
    const prepared = await prepareVacancy(makeCard({ contacts: [phoneImage, emailLink] }), sha256Hex);
    await repos.vacancies.upsert(prepared, now);
    const images = await repos.vacancies.readContactImages([prepared.contacts[0].imageHash]);
    expect(images.get(prepared.contacts[0].imageHash)).toBe(PNG_BASE64);
    expect(images.size).toBe(1);
  });

  it("writes a crawl of a hundred vacancies through a handful of bridge calls", async () => {
    const { repos, driver } = await openCapacitor();
    let calls = 0;
    const methods: Array<"query" | "run" | "exec" | "begin" | "commit" | "rollback"> = [
      "query",
      "run",
      "exec",
      "begin",
      "commit",
      "rollback",
    ];
    for (const name of methods) {
      const original = driver[name].bind(driver);
      (driver[name] as unknown) = async (...args: unknown[]) => {
        calls += 1;
        return (original as (...input: unknown[]) => Promise<unknown>)(...args);
      };
    }
    const now = new Date("2026-12-19T12:00:00.000Z");
    const cards = Array.from({ length: 95 }, (_, index) =>
      makeCard({
        externalId: `15_${index + 1}`,
        title: `Вакансия ${index + 1}`,
        contacts: [phoneImage, emailLink],
      }),
    );
    const prepared = await Promise.all(
      cards.map((card) => prepareVacancy(card, sha256Hex)),
    );

    const first = await repos.transaction((tx) => tx.vacancies.upsertMany(prepared, now));
    expect(first).toEqual({ inserted: 95, updated: 0 });
    expect(calls).toBeLessThanOrEqual(20);
    expect(driver.raw.prepare("SELECT COUNT(*) AS n FROM vacancies").get()).toEqual({ n: 95 });
    expect(driver.raw.prepare("SELECT COUNT(*) AS n FROM vacancy_contacts").get()).toEqual({
      n: 190,
    });
    expect(driver.raw.prepare("SELECT COUNT(*) AS n FROM contact_images").get()).toEqual({ n: 1 });

    calls = 0;
    const second = await repos.transaction((tx) => tx.vacancies.upsertMany(prepared, now));
    expect(second).toEqual({ inserted: 0, updated: 95 });
    expect(calls).toBeLessThanOrEqual(6);
  });

  it("repairs a missing contact image when unchanged contacts are seen again", async () => {
    const { repos, driver } = await openCapacitor();
    const now = new Date("2026-12-19T12:00:00.000Z");
    const prepared = await prepareVacancy(
      makeCard({ contacts: [phoneImage, emailLink] }),
      sha256Hex,
    );
    await repos.vacancies.upsertMany([prepared], now);
    driver.raw.prepare("DELETE FROM contact_images").run();

    const again = await repos.vacancies.upsertMany(
      [prepared],
      new Date("2026-12-19T12:05:00.000Z"),
    );
    expect(again).toEqual({ inserted: 0, updated: 1 });
    const images = await repos.vacancies.readContactImages([prepared.contacts[0].imageHash]);
    expect(images.get(prepared.contacts[0].imageHash)).toBe(PNG_BASE64);
  });

  it("marks and unmarks many vacancies in a few bridge calls", async () => {
    const { repos, driver } = await openCapacitor();
    const now = new Date("2026-12-19T12:00:00.000Z");
    const cards = Array.from({ length: 95 }, (_, index) =>
      makeCard({ externalId: `15_${index + 1}`, title: `Вакансия ${index + 1}` }),
    );
    const prepared = await Promise.all(cards.map((card) => prepareVacancy(card, sha256Hex)));
    await repos.vacancies.upsertMany(prepared, now);
    const ids = (await repos.vacancies.list("all", now)).map((row) => row.id);

    let calls = 0;
    const methods: Array<"query" | "run" | "exec" | "begin" | "commit" | "rollback"> = [
      "query",
      "run",
      "exec",
      "begin",
      "commit",
      "rollback",
    ];
    for (const name of methods) {
      const original = driver[name].bind(driver);
      (driver[name] as unknown) = async (...args: unknown[]) => {
        calls += 1;
        return (original as (...input: unknown[]) => Promise<unknown>)(...args);
      };
    }

    await applyStateCommand(repos, { action: "status-many", ids, status: "responded" }, now);
    expect(calls).toBeLessThanOrEqual(12);
    const marked = await repos.vacancies.getFactsMany(ids);
    expect(ids.every((id) => marked.get(id)?.status === "responded")).toBe(true);

    const chip = (await repos.actions.readRecent())[0];
    calls = 0;
    await undoAction(repos, chip.id, new Date(now.getTime() + 1000));
    expect(calls).toBeLessThanOrEqual(10);
    const unmarked = await repos.vacancies.getFactsMany(ids);
    expect(ids.every((id) => unmarked.get(id)?.status === "none")).toBe(true);
  });

  it("restores a deleted tag on many vacancies in a few bridge calls", async () => {
    const { repos, driver } = await openCapacitor();
    const now = new Date("2026-12-19T12:00:00.000Z");
    const cards = Array.from({ length: 95 }, (_, index) =>
      makeCard({ externalId: `15_${index + 1}` }),
    );
    const prepared = await Promise.all(cards.map((card) => prepareVacancy(card, sha256Hex)));
    await repos.vacancies.upsertMany(prepared, now);
    const ids = (await repos.vacancies.list("all", now)).map((row) => row.id);
    const tag = await repos.tags.create("Тег", "blue", now);
    for (const id of ids) await repos.tags.setVacancyTag(id, tag.id, true, now);
    const deleted = await repos.tags.delete(tag.id, new Date(now.getTime() + 1000));

    let calls = 0;
    const methods: Array<"query" | "run" | "exec" | "begin" | "commit" | "rollback"> = [
      "query",
      "run",
      "exec",
      "begin",
      "commit",
      "rollback",
    ];
    for (const name of methods) {
      const original = driver[name].bind(driver);
      (driver[name] as unknown) = async (...args: unknown[]) => {
        calls += 1;
        return (original as (...input: unknown[]) => Promise<unknown>)(...args);
      };
    }

    const later = new Date(now.getTime() + 2000);
    const restored = await repos.tags.restore({ ...deleted, vacancyIds: [...ids, 99999] }, later);
    expect(restored).toEqual(deleted);
    expect(calls).toBeLessThanOrEqual(6);
    expect(await repos.tags.list()).toEqual([{ ...restored, count: 95 }]);
    expect((await repos.vacancies.get(ids[0], later))?.tags.map((row) => row.id)).toContain(tag.id);
  });

  it("applies many recognised texts and OCR cache rows in batches", async () => {
    const { repos, driver } = await openCapacitor();
    const now = new Date("2026-12-19T12:00:00.000Z");
    const cards = Array.from({ length: 95 }, (_, index) => {
      const base64 = Buffer.from(`image-${index + 1}`).toString("base64");
      return makeCard({
        externalId: `15_${index + 1}`,
        contacts: [
          {
            kind: "phone" as const,
            operator: "velcom",
            src: `data: image/png;base64,${base64}`,
            base64,
          },
        ],
      });
    });
    const prepared = await Promise.all(cards.map((card) => prepareVacancy(card, sha256Hex)));
    await repos.vacancies.upsertMany(prepared, now);

    let calls = 0;
    const methods: Array<"query" | "run" | "exec" | "begin" | "commit" | "rollback"> = [
      "query",
      "run",
      "exec",
      "begin",
      "commit",
      "rollback",
    ];
    for (const name of methods) {
      const original = driver[name].bind(driver);
      (driver[name] as unknown) = async (...args: unknown[]) => {
        calls += 1;
        return (original as (...input: unknown[]) => Promise<unknown>)(...args);
      };
    }

    const updates = prepared.map((vacancy) => ({
      imageHash: vacancy.contacts[0].imageHash,
      value: "+375291234567",
      valueRaw: "+375 29 123-45-67",
      valid: true,
    }));
    await repos.transaction((tx) => tx.ocr.applyContactTexts(updates));
    expect(calls).toBeLessThanOrEqual(4);
    const listed = await repos.vacancies.list("all", now);
    const first = await repos.vacancies.get(listed[0].id, now);
    expect(first?.contacts[0].value).toBe("+375291234567");

    calls = 0;
    const entries = prepared.map((vacancy) => ({
      imageHash: vacancy.contacts[0].imageHash,
      engine: "engine-1",
      kind: "phone" as const,
      text: "+375291234567",
      valid: true,
      createdAt: now.toISOString(),
    }));
    await repos.transaction((tx) => tx.ocr.upsertCaches(entries));
    expect(calls).toBeLessThanOrEqual(4);
    expect((await repos.ocr.readCache("engine-1")).length).toBe(95);
  });

  it("reports a duplicate tag name as TagNameTakenError without a SQLite code", async () => {
    const { repos } = await openCapacitor();
    const now = new Date("2026-12-19T12:00:00.000Z");
    const tag = await repos.tags.create("Работа", "green", now);
    await expect(repos.tags.create("работа", "red", now)).rejects.toBeInstanceOf(TagNameTakenError);
    const other = await repos.tags.create("Дом", "green", now);
    await expect(repos.tags.update(other.id, "РАБОТА", "blue")).rejects.toBeInstanceOf(
      TagNameTakenError,
    );
    expect((await repos.tags.get(tag.id))?.name).toBe("Работа");
  });

  it("rejects an unknown vacancy on state writes", async () => {
    const { repos } = await openCapacitor();
    await expect(
      repos.state.setVacancyState(424242, { status: "favorite" }, new Date()),
    ).rejects.toBeInstanceOf(UnknownVacancyError);
  });
});
