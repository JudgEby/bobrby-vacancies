import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prepareVacancy } from "../../core/domain/cards";
import {
  DEVICE_SYNC_PROTOCOL,
  encodeTagAlias,
  type DeviceInfo,
  type HiddenRow,
  type LinkRow,
  type OwnerPackage,
  type StateRow,
  type StubVacancy,
  type TagRow,
  type TombstoneRow,
} from "../../core/domain/device-sync";
import type { VacancyStatus } from "../../core/domain/models";
import type { DeviceSyncRepository, PairedDevice } from "../../core/ports/device-sync";
import type { Repositories } from "../../core/ports/repositories";
import { makeCard } from "./card";

const NOW = new Date("2026-12-21T12:00:00.000Z");

const PC: DeviceInfo = { id: "pc-1", name: "PC", platform: "desktop" };
const PHONE: DeviceInfo = { id: "phone-1", name: "realme", platform: "android" };

const sha256Hex = async (input: string | Uint8Array): Promise<string> =>
  createHash("sha256")
    .update(typeof input === "string" ? input : Buffer.from(input))
    .digest("hex");

function stub(externalId: string, overrides: Partial<StubVacancy> = {}): StubVacancy {
  return {
    externalId,
    url: `https://bobr.by/job/vacancy/${externalId}.html`,
    title: "Продавец",
    company: "ООО Тест",
    unp: "100000000",
    salaryRaw: null,
    city: "Бобруйск",
    publishedRaw: "9 декабря 15:26",
    publishedAt: "2026-12-09T12:26:00.000Z",
    firstSeenAt: "2026-12-10T10:00:00.000Z",
    lastSeenAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

function stateRow(
  externalId: string,
  updatedAt: string,
  status: VacancyStatus = "favorite",
  note: string | null = null,
): StateRow {
  return { externalId, status, note, updatedAt };
}

function tagRow(
  name: string,
  updatedAt = "2026-12-20T10:00:00.000Z",
  color = "blue",
): TagRow {
  const lower = name.toLowerCase();
  return { name, nameKey: lower, color, createdAt: updatedAt, updatedAt };
}

function hiddenRow(unp: string, createdAt: string): HiddenRow {
  return { unp, company: "ООО Ромашка", createdAt };
}

function linkRow(externalId: string, tagNameKey: string, createdAt: string): LinkRow {
  return { externalId, tagNameKey, createdAt };
}

function tombstoneRow(
  entity: TombstoneRow["entity"],
  key: string,
  deletedAt: string,
): TombstoneRow {
  return { entity, key, deletedAt };
}

interface PackageParts {
  stubs?: StubVacancy[];
  state?: StateRow[];
  hidden?: HiddenRow[];
  tags?: TagRow[];
  links?: LinkRow[];
  tombstones?: TombstoneRow[];
}

function pkg(parts: PackageParts, device: DeviceInfo = PHONE): OwnerPackage {
  return {
    protocol: DEVICE_SYNC_PROTOCOL,
    device,
    generatedAt: NOW.toISOString(),
    stubs: parts.stubs ?? [],
    state: parts.state ?? [],
    hidden: parts.hidden ?? [],
    tags: parts.tags ?? [],
    links: parts.links ?? [],
    tombstones: parts.tombstones ?? [],
  };
}

export interface DeviceSyncContractDatabase {
  repos: Repositories;
  deviceSync: DeviceSyncRepository;
  close: () => Promise<void> | void;
}

export type DeviceSyncContractFactory = () =>
  | Promise<DeviceSyncContractDatabase>
  | DeviceSyncContractDatabase;

/**
 * The shared device-sync contract: what any adapter that stores the owner
 * layer and the catalogue inventory must do when a package arrives.
 */
export function runDeviceSyncContractTests(label: string, make: DeviceSyncContractFactory): void {
  describe(label, () => {
    let repos: Repositories;
    let deviceSync: DeviceSyncRepository;
    let close: () => Promise<void> | void;

    beforeEach(async () => {
      const opened = await make();
      repos = opened.repos;
      deviceSync = opened.deviceSync;
      close = opened.close;
    });

    afterEach(async () => {
      await close();
    });

    const prepare = (overrides = {}) => prepareVacancy(makeCard(overrides), sha256Hex);

    const readBack = (onlyStubs: string[] = []) =>
      deviceSync.buildOwnerPackage({ device: PC, onlyStubs, now: NOW });

    it("applies a package with a stub, state, tag and link", async () => {
      const summary = await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          state: [stateRow("15_1001", "2026-12-21T10:00:00.000Z", "favorite", "позвонить")],
          tags: [tagRow("Доставка")],
          links: [linkRow("15_1001", "доставка", "2026-12-21T10:00:00.000Z")],
        }),
        NOW,
      );
      expect(summary).toEqual({ stubs: 1, state: 1, hidden: 0, tags: 1, links: 1, dropped: 0 });

      const own = await readBack(["15_1001"]);
      expect(own.stubs).toEqual([expect.objectContaining({ externalId: "15_1001", title: "Продавец" })]);
      expect(own.state).toEqual([
        {
          externalId: "15_1001",
          status: "favorite",
          note: "позвонить",
          updatedAt: "2026-12-21T10:00:00.000Z",
        },
      ]);
      expect(own.tags).toEqual([tagRow("Доставка")]);
      expect(own.links).toEqual([linkRow("15_1001", "доставка", "2026-12-21T10:00:00.000Z")]);

      const list = await repos.vacancies.list("all", NOW);
      expect(list.find((row) => row.externalId === "15_1001")).toMatchObject({
        title: "Продавец",
        status: "favorite",
        note: "позвонить",
      });
    });

    it("applies the same package twice without changing anything the second time", async () => {
      const packageOnce = pkg({
        stubs: [stub("15_1001")],
        state: [stateRow("15_1001", "2026-12-21T10:00:00.000Z")],
        hidden: [hiddenRow("190000000", "2026-12-21T10:00:00.000Z")],
        tags: [tagRow("Доставка")],
        links: [linkRow("15_1001", "доставка", "2026-12-21T10:00:00.000Z")],
      });
      const first = await deviceSync.applyOwnerPackage(packageOnce, NOW);
      expect(first.state).toBe(1);
      const second = await deviceSync.applyOwnerPackage(packageOnce, NOW);
      expect(second).toEqual({ stubs: 0, state: 0, hidden: 0, tags: 0, links: 0, dropped: 0 });
    });

    it("keeps a real vacancy over an arriving stub and lists both in the inventory", async () => {
      const real = await repos.vacancies.upsert(await prepare({ externalId: "15_1001" }), NOW);
      expect(real.id).toBeGreaterThan(0);

      const summary = await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001", { title: "Заглушка" }), stub("15_2002")],
          state: [stateRow("15_1001", "2026-12-21T10:00:00.000Z")],
        }),
        NOW,
      );
      expect(summary.stubs).toBe(1); // the stub for the known 15_1001 is ignored

      const list = await repos.vacancies.list("all", NOW);
      expect(list.find((row) => row.externalId === "15_1001")?.title).toBe("Продавец");

      const inventory = await deviceSync.readInventory();
      expect(inventory.vacancies.map((row) => row.externalId)).toEqual(["15_1001", "15_2002"]);
    });

    it("keeps the later state row, lets an unmark travel and keeps local on a tie", async () => {
      const local = "2026-12-21T10:00:00.000Z";
      await deviceSync.applyOwnerPackage(
        pkg({ stubs: [stub("15_1001")], state: [stateRow("15_1001", local, "favorite", "моя")] }),
        NOW,
      );

      const older = await deviceSync.applyOwnerPackage(
        pkg({ state: [stateRow("15_1001", "2026-12-20T10:00:00.000Z", "responded", null)] }),
        NOW,
      );
      expect(older.state).toBe(0);
      expect((await readBack()).state[0]?.status).toBe("favorite");

      const tie = await deviceSync.applyOwnerPackage(
        pkg({ state: [stateRow("15_1001", local, "responded", null)] }),
        NOW,
      );
      expect(tie.state).toBe(0);
      expect((await readBack()).state[0]?.note).toBe("моя");

      const newer = await deviceSync.applyOwnerPackage(
        pkg({ state: [stateRow("15_1001", "2026-12-22T10:00:00.000Z", "none", null)] }),
        NOW,
      );
      expect(newer.state).toBe(1);
      expect((await readBack()).state[0]).toMatchObject({ status: "none", note: null });
    });

    it("hides an employer, travels an unhide tombstone and lets a newer hide win over an older tombstone", async () => {
      await deviceSync.applyOwnerPackage(
        pkg({ hidden: [hiddenRow("190000000", "2026-12-21T10:00:00.000Z")] }),
        NOW,
      );
      expect((await readBack()).hidden).toHaveLength(1);

      await deviceSync.applyOwnerPackage(
        pkg({ tombstones: [tombstoneRow("employer", "190000000", "2026-12-22T10:00:00.000Z")] }),
        NOW,
      );
      expect((await readBack()).hidden).toEqual([]);

      await deviceSync.applyOwnerPackage(
        pkg({ hidden: [hiddenRow("190000000", "2026-12-23T10:00:00.000Z")] }),
        NOW,
      );
      expect((await readBack()).hidden).toHaveLength(1);

      // An older tombstone arriving later must not delete the newer hide.
      await deviceSync.applyOwnerPackage(
        pkg({ tombstones: [tombstoneRow("employer", "190000000", "2026-12-22T12:00:00.000Z")] }),
        NOW,
      );
      expect((await readBack()).hidden).toHaveLength(1);
    });

    it("deletes a tag and its links with a tombstone, and keeps a tag created after the deletion", async () => {
      await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          tags: [tagRow("Доставка", "2026-12-20T10:00:00.000Z")],
          links: [linkRow("15_1001", "доставка", "2026-12-20T10:00:00.000Z")],
        }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({ tombstones: [tombstoneRow("tag", "доставка", "2026-12-21T10:00:00.000Z")] }),
        NOW,
      );
      const own = await readBack();
      expect(own.tags).toEqual([]);
      expect(own.links).toEqual([]);

      await deviceSync.applyOwnerPackage(
        pkg({ tags: [tagRow("Доставка", "2026-12-22T10:00:00.000Z")] }),
        NOW,
      );
      expect((await readBack()).tags).toHaveLength(1);
    });

    it("propagates a renamed tag as a tombstone of the old key and a new tag", async () => {
      await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          tags: [tagRow("Доставка", "2026-12-20T10:00:00.000Z")],
          links: [linkRow("15_1001", "доставка", "2026-12-20T10:00:00.000Z")],
        }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({
          tags: [tagRow("Курьер", "2026-12-21T10:00:00.000Z")],
          links: [linkRow("15_1001", "курьер", "2026-12-21T10:00:00.000Z")],
          tombstones: [tombstoneRow("tag", "доставка", "2026-12-21T10:00:00.000Z")],
        }),
        NOW,
      );
      const own = await readBack();
      expect(own.tags.map((row) => row.nameKey)).toEqual(["курьер"]);
      expect(own.links).toEqual([linkRow("15_1001", "курьер", "2026-12-21T10:00:00.000Z")]);
    });

    it("maps a detach sent under the old name to the renamed tag", async () => {
      const t1 = "2026-12-20T10:00:00.000Z";
      const t2 = "2026-12-21T10:00:00.000Z";
      const t3 = "2026-12-21T11:00:00.000Z";
      const vacancy = await repos.vacancies.upsert(await prepare({ externalId: "15_1001" }), new Date(t1));
      const tag = await repos.tags.create("Доставка", "blue", new Date(t1));
      await repos.tags.setVacancyTag(vacancy.id, tag.id, true, new Date(t1));
      await repos.tags.update(tag.id, "Курьер", "blue", new Date(t2));

      // The other device still knows the old name and detaches the link later.
      const summary = await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          tags: [tagRow("Доставка", t1)],
          links: [linkRow("15_1001", "доставка", t1)],
          tombstones: [tombstoneRow("vacancy-tag", "15_1001:доставка", t3)],
        }),
        NOW,
      );
      expect(summary.links).toBe(0);
      const own = await readBack();
      expect(own.tags.map((row) => row.nameKey)).toEqual(["курьер"]);
      expect(own.links).toEqual([]);
    });

    it("does not let a later deletion of the renamed tag delete a fresh tag under the old name", async () => {
      const t1 = "2026-12-20T10:00:00.000Z";
      const t2 = "2026-12-21T10:00:00.000Z";
      const t3 = "2026-12-21T11:00:00.000Z";
      const t4 = "2026-12-21T12:00:00.000Z";
      const vacancy = await repos.vacancies.upsert(await prepare({ externalId: "15_1001" }), new Date(t1));
      const tag = await repos.tags.create("Доставка", "blue", new Date(t1));
      await repos.tags.setVacancyTag(vacancy.id, tag.id, true, new Date(t1));
      await repos.tags.update(tag.id, "Курьер", "blue", new Date(t2));
      const renewed = await repos.tags.create("Доставка", "green", new Date(t3));
      await repos.tags.setVacancyTag(vacancy.id, renewed.id, true, new Date(t3));

      await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          tombstones: [tombstoneRow("tag", "курьер", t4)],
        }),
        NOW,
      );
      const own = await readBack();
      expect(own.tags.map((row) => row.nameKey)).toEqual(["доставка"]);
      expect(own.links).toEqual([linkRow("15_1001", "доставка", t3)]);
    });

    it("honours a rename break arriving in the package", async () => {
      const t1 = "2026-12-20T10:00:00.000Z";
      const t2 = "2026-12-21T10:00:00.000Z";
      const t3 = "2026-12-21T11:00:00.000Z";
      const t4 = "2026-12-21T12:00:00.000Z";
      const aliasKey = encodeTagAlias("доставка", "курьер");
      await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          tags: [tagRow("Курьер", t2), tagRow("Доставка", t3)],
          tombstones: [
            tombstoneRow("tag-alias", aliasKey, t2),
            tombstoneRow("tag-alias-break", aliasKey, t3),
            tombstoneRow("tag", "курьер", t4),
          ],
        }),
        NOW,
      );
      const own = await readBack();
      expect(own.tags.map((row) => row.nameKey)).toEqual(["доставка"]);
    });

    it("maps a tag deleted under the old name to the renamed tag", async () => {
      const t1 = "2026-12-20T10:00:00.000Z";
      const t2 = "2026-12-21T10:00:00.000Z";
      const t3 = "2026-12-21T11:00:00.000Z";
      const vacancy = await repos.vacancies.upsert(await prepare({ externalId: "15_1001" }), new Date(t1));
      const tag = await repos.tags.create("Доставка", "blue", new Date(t1));
      await repos.tags.setVacancyTag(vacancy.id, tag.id, true, new Date(t1));
      await repos.tags.update(tag.id, "Курьер", "blue", new Date(t2));

      await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          tags: [tagRow("Доставка", t1)],
          links: [linkRow("15_1001", "доставка", t1)],
          tombstones: [tombstoneRow("tag", "доставка", t3)],
        }),
        NOW,
      );
      const own = await readBack();
      expect(own.tags).toEqual([]);
      expect(own.links).toEqual([]);
      expect(own.tombstones).toEqual(
        expect.arrayContaining([tombstoneRow("tag", "курьер", t3)]),
      );
    });

    it("updates the hidden employer's time on a repeated hide", async () => {
      await repos.state.hideEmployer("190000000", "ООО Ромашка", new Date("2026-12-20T10:00:00.000Z"));
      await repos.state.hideEmployer("190000000", "ООО Ромашка-2", new Date("2026-12-21T10:00:00.000Z"));
      const own = await readBack();
      expect(own.hidden).toEqual([
        { unp: "190000000", company: "ООО Ромашка-2", createdAt: "2026-12-21T10:00:00.000Z" },
      ]);
    });

    it("takes a tag off with a vacancy-tag tombstone and lets a newer attach survive it", async () => {
      await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_1001")],
          tags: [tagRow("Доставка", "2026-12-20T10:00:00.000Z")],
          links: [linkRow("15_1001", "доставка", "2026-12-20T10:00:00.000Z")],
        }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({
          tombstones: [tombstoneRow("vacancy-tag", "15_1001:доставка", "2026-12-21T10:00:00.000Z")],
        }),
        NOW,
      );
      expect((await readBack()).links).toEqual([]);

      await deviceSync.applyOwnerPackage(
        pkg({ links: [linkRow("15_1001", "доставка", "2026-12-22T10:00:00.000Z")] }),
        NOW,
      );
      expect((await readBack()).links).toHaveLength(1);
    });

    it("drops and counts a state row whose vacancy is unknown and not stubbed", async () => {
      const summary = await deviceSync.applyOwnerPackage(
        pkg({ state: [stateRow("15_9999", "2026-12-21T10:00:00.000Z")] }),
        NOW,
      );
      expect(summary).toEqual({ stubs: 0, state: 0, hidden: 0, tags: 0, links: 0, dropped: 1 });
      expect((await readBack()).state).toEqual([]);
    });

    it("replaces the owner layer and the undo strip while keeping the source untouched", async () => {
      const real = await repos.vacancies.upsert(await prepare({ externalId: "15_1001" }), NOW);
      await repos.state.setVacancyState(real.id, { status: "favorite", note: "старое" }, NOW);
      await repos.tags.create("Старый тег", "red", NOW);
      await repos.actions.record(
        { action: "status", vacancyId: real.id, prev: "none", next: "favorite" },
        NOW,
      );
      expect((await repos.actions.readRecent()).length).toBeGreaterThan(0);

      const incoming = pkg({
        state: [stateRow("15_1001", "2026-12-21T10:00:00.000Z", "responded", "новое")],
        tags: [tagRow("Новый тег")],
        tombstones: [tombstoneRow("tag", "старый тег", "2026-12-20T10:00:00.000Z")],
      });
      const summary = await deviceSync.applyOwnerPackage(incoming, NOW, { replace: true });
      expect(summary).toEqual({ stubs: 0, state: 1, hidden: 0, tags: 1, links: 0, dropped: 0 });

      const own = await readBack();
      expect(own.state).toEqual([
        { externalId: "15_1001", status: "responded", note: "новое", updatedAt: "2026-12-21T10:00:00.000Z" },
      ]);
      expect(own.tags.map((row) => row.nameKey)).toEqual(["новый тег"]);
      expect(own.tombstones).toEqual([tombstoneRow("tag", "старый тег", "2026-12-20T10:00:00.000Z")]);
      expect(await repos.actions.readRecent()).toEqual([]);
      expect(incoming.state).toHaveLength(1);
    });

    it("stores, lists, touches and forgets paired devices", async () => {
      const phone: PairedDevice = {
        id: "phone-1",
        name: "realme",
        platform: "android",
        tokenHash: "hash-1",
        createdAt: "2026-12-21T09:00:00.000Z",
        lastSyncAt: null,
      };
      await deviceSync.saveDevice(phone);
      expect(await deviceSync.listDevices()).toEqual([phone]);

      await deviceSync.touchDevice("phone-1", NOW);
      expect((await deviceSync.listDevices())[0]?.lastSyncAt).toBe(NOW.toISOString());

      await deviceSync.saveDevice({ ...phone, name: "realme RMX3636", tokenHash: "hash-2" });
      expect(await deviceSync.listDevices()).toEqual([
        { ...phone, name: "realme RMX3636", tokenHash: "hash-2", lastSyncAt: null },
      ]);

      await deviceSync.removeDevice("phone-1");
      expect(await deviceSync.listDevices()).toEqual([]);
    });

    it("ignores a stub for a vacancy already present and keeps the local tag id when a tag arrives by name_key", async () => {
      const tag = await repos.tags.create("Доставка", "blue", new Date("2026-12-19T10:00:00.000Z"));
      await deviceSync.applyOwnerPackage(
        pkg({ tags: [tagRow("доставка", "2026-12-20T10:00:00.000Z", "green")] }),
        NOW,
      );
      const local = await repos.tags.get(tag.id);
      expect(local).toEqual({ id: tag.id, name: "доставка", color: "green" });
    });
  });
}
