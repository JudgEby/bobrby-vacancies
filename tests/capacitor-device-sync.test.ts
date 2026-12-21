import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

import { createDesktopDeviceSyncRepository } from "../adapters/desktop/device-sync";
import { createCapacitorDeviceSyncRepository } from "../adapters/capacitor/device-sync";
import { migrateCapacitorDatabase } from "../adapters/capacitor/migrations";
import { createCapacitorRepositories } from "../adapters/capacitor/repositories";
import {
  DEVICE_SYNC_PROTOCOL,
  type OwnerPackage,
} from "../core/domain/device-sync";
import { createTestDatabase } from "./helpers/database";
import { runDeviceSyncContractTests } from "./helpers/device-sync-contract";
import { createNodeDriver } from "./helpers/sqlite-node-driver";
import { createTempStorage } from "./helpers/temp-storage";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

async function openCapacitor() {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-cap-sync-"));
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

runDeviceSyncContractTests("capacitor device sync", async () => {
  const { repos, driver } = await openCapacitor();
  return {
    repos,
    deviceSync: repos.deviceSync,
    close: () => {},
  };
});

const TABLES: Record<string, string> = {
  vacancies: "SELECT * FROM vacancies ORDER BY external_id",
  vacancy_state: "SELECT s.* FROM vacancy_state s JOIN vacancies v ON v.id = s.vacancy_id ORDER BY v.external_id",
  employer_hidden: "SELECT * FROM employer_hidden ORDER BY unp",
  tags: "SELECT * FROM tags ORDER BY name_key",
  vacancy_tags:
    "SELECT v.external_id, t.name_key, vt.created_at FROM vacancy_tags vt JOIN vacancies v ON v.id = vt.vacancy_id JOIN tags t ON t.id = vt.tag_id ORDER BY v.external_id, t.name_key",
  sync_tombstones: "SELECT * FROM sync_tombstones ORDER BY entity, key",
  sync_devices: "SELECT * FROM sync_devices ORDER BY id",
};

function dump(db: Database.Database): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const [table, sql] of Object.entries(TABLES)) {
    out[table] = db.prepare(sql).all() as Record<string, unknown>[];
  }
  return out;
}

describe("capacitor device-sync adapter parity with desktop", () => {
  it("merges the same packages to the same rows on both adapters", async () => {
    const desktop = createTestDatabase();
    cleanups.push(() => desktop.close());
    const capacitor = await openCapacitor();
    const desktopSync = createDesktopDeviceSyncRepository(desktop.db);
    const capacitorSync = createCapacitorDeviceSyncRepository(capacitor.driver);

    const now = new Date("2026-12-21T12:00:00.000Z");
    const first: OwnerPackage = {
      protocol: DEVICE_SYNC_PROTOCOL,
      device: { id: "phone-1", name: "realme", platform: "android" },
      generatedAt: now.toISOString(),
      stubs: [
        {
          externalId: "15_1001",
          url: "https://bobr.by/job/vacancy/1001.html",
          title: "Продавец",
          company: "ООО Тест",
          unp: "100000000",
          salaryRaw: "1000 BYN",
          city: "Бобруйск",
          publishedRaw: "9 декабря 15:26",
          publishedAt: "2026-12-09T12:26:00.000Z",
          firstSeenAt: "2026-12-10T10:00:00.000Z",
          lastSeenAt: "2026-12-10T10:00:00.000Z",
        },
      ],
      vacancies: [],
      contacts: [],
      ocrCache: [],
      state: [
        {
          externalId: "15_1001",
          status: "favorite",
          note: "позвонить",
          updatedAt: "2026-12-21T10:00:00.000Z",
        },
      ],
      hidden: [{ unp: "190000000", company: "ООО Ромашка", createdAt: "2026-12-21T10:00:00.000Z" }],
      tags: [
        {
          name: "Доставка",
          nameKey: "доставка",
          color: "blue",
          createdAt: "2026-12-20T10:00:00.000Z",
          updatedAt: "2026-12-20T10:00:00.000Z",
        },
      ],
      links: [
        { externalId: "15_1001", tagNameKey: "доставка", createdAt: "2026-12-21T10:00:00.000Z" },
      ],
      tombstones: [{ entity: "employer", key: "200000000", deletedAt: "2026-12-19T10:00:00.000Z" }],
    };
    const second: OwnerPackage = {
      protocol: DEVICE_SYNC_PROTOCOL,
      device: { id: "phone-1", name: "realme", platform: "android" },
      generatedAt: now.toISOString(),
      stubs: [],
      vacancies: [],
      contacts: [],
      ocrCache: [],
      state: [
        {
          externalId: "15_1001",
          status: "responded",
          note: null,
          updatedAt: "2026-12-22T10:00:00.000Z",
        },
      ],
      hidden: [],
      tags: [
        {
          name: "Курьер",
          nameKey: "курьер",
          color: "green",
          createdAt: "2026-12-22T10:00:00.000Z",
          updatedAt: "2026-12-22T10:00:00.000Z",
        },
      ],
      links: [
        { externalId: "15_1001", tagNameKey: "курьер", createdAt: "2026-12-22T10:00:00.000Z" },
      ],
      tombstones: [{ entity: "tag", key: "доставка", deletedAt: "2026-12-22T10:00:00.000Z" }],
    };

    expect(await desktopSync.applyOwnerPackage(first, now)).toEqual(
      await capacitorSync.applyOwnerPackage(first, now),
    );
    expect(await desktopSync.applyOwnerPackage(second, now)).toEqual(
      await capacitorSync.applyOwnerPackage(second, now),
    );
    expect(dump(capacitor.driver.raw)).toEqual(dump(desktop.db));
  });
});
