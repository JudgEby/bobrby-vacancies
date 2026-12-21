import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prepareVacancy } from "../../core/domain/cards";
import {
  DEVICE_SYNC_PROTOCOL,
  encodeTagAlias,
  type ContactRow,
  type DeviceInfo,
  type HiddenRow,
  type LinkRow,
  type OcrCacheRow,
  type OwnerPackage,
  type StateRow,
  type StubVacancy,
  type TagRow,
  type TombstoneRow,
  type VacancyRow,
} from "../../core/domain/device-sync";
import type { VacancyStatus } from "../../core/domain/models";
import type { DeviceSyncRepository, PairedDevice } from "../../core/ports/device-sync";
import type { Repositories } from "../../core/ports/repositories";
import { makeCard, twoPhones } from "./card";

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

function vacancyRow(overrides: Partial<VacancyRow> = {}): VacancyRow {
  return {
    externalId: "15_1001",
    url: "https://bobr.by/job/vacancy/15_1001.html",
    title: "Продавец",
    descriptionHtml: "<p>Описание</p>",
    descriptionText: "Описание",
    salaryRaw: "1000 BYN",
    contactName: "Анна",
    company: "ООО Тест",
    companyUrl: "https://bobr.by/company/100000000",
    unp: "100000000",
    city: "Бобруйск",
    publishedRaw: "9 декабря 15:26",
    publishedAt: "2026-12-09T12:26:00.000Z",
    isVip: false,
    firstSeenAt: "2026-12-10T10:00:00.000Z",
    lastSeenAt: "2026-12-10T10:00:00.000Z",
    removedAt: null,
    contentHash: "hash-1",
    ...overrides,
  };
}

function contactRow(overrides: Partial<ContactRow> = {}): ContactRow {
  return {
    externalId: "15_1001",
    kind: "phone",
    position: 0,
    operator: "velcom",
    imageHash: "image-1",
    value: null,
    valueRaw: null,
    valid: false,
    ...overrides,
  };
}

function ocrRow(overrides: Partial<OcrCacheRow> = {}): OcrCacheRow {
  return {
    imageHash: "image-1",
    engine: "engine-a",
    kind: "phone",
    text: "8 029 123-45-67",
    valid: true,
    attempts: 1,
    createdAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

interface PackageParts {
  stubs?: StubVacancy[];
  vacancies?: VacancyRow[];
  contacts?: ContactRow[];
  ocrCache?: OcrCacheRow[];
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
    vacancies: parts.vacancies ?? [],
    contacts: parts.contacts ?? [],
    ocrCache: parts.ocrCache ?? [],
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
      expect(summary).toEqual({
        stubs: 1,
        vacancies: 0,
        contacts: 0,
        images: 0,
        ocr: 0,
        state: 1,
        hidden: 0,
        tags: 1,
        links: 1,
        dropped: 0,
      });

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
      expect(second).toEqual({
        stubs: 0,
        vacancies: 0,
        contacts: 0,
        images: 0,
        ocr: 0,
        state: 0,
        hidden: 0,
        tags: 0,
        links: 0,
        dropped: 0,
      });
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
      expect(summary).toEqual({
        stubs: 0,
        vacancies: 0,
        contacts: 0,
        images: 0,
        ocr: 0,
        state: 0,
        hidden: 0,
        tags: 0,
        links: 0,
        dropped: 1,
      });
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
        vacancies: [vacancyRow({ externalId: "15_1001" })],
        state: [stateRow("15_1001", "2026-12-21T10:00:00.000Z", "responded", "новое")],
        tags: [tagRow("Новый тег")],
        tombstones: [tombstoneRow("tag", "старый тег", "2026-12-20T10:00:00.000Z")],
      });
      const summary = await deviceSync.applyOwnerPackage(incoming, NOW, { replace: true });
      expect(summary).toEqual({
        stubs: 0,
        vacancies: 1,
        contacts: 0,
        images: 0,
        ocr: 0,
        state: 1,
        hidden: 0,
        tags: 1,
        links: 0,
        dropped: 0,
      });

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

    it("applies full vacancies, contacts and OCR rows and reports a repeated package as empty", async () => {
      const incoming = pkg({
        vacancies: [vacancyRow()],
        contacts: [contactRow({ value: "80291234567", valueRaw: "8 029 123-45-67", valid: true })],
        ocrCache: [ocrRow()],
      });
      const summary = await deviceSync.applyOwnerPackage(incoming, NOW);
      expect(summary).toMatchObject({ vacancies: 1, contacts: 1, ocr: 1 });

      const list = await repos.vacancies.list("all", NOW);
      const card = list.find((row) => row.externalId === "15_1001");
      expect(card).toMatchObject({
        title: "Продавец",
        descriptionText: "Описание",
        company: "ООО Тест",
        salaryRaw: "1000 BYN",
      });
      const detail = await repos.vacancies.get(card!.id, NOW);
      expect(detail).toMatchObject({
        descriptionHtml: "<p>Описание</p>",
        companyUrl: "https://bobr.by/company/100000000",
        unp: "100000000",
        city: "Бобруйск",
        isVip: false,
        firstSeenAt: "2026-12-10T10:00:00.000Z",
        lastSeenAt: "2026-12-10T10:00:00.000Z",
        removedAt: null,
      });
      expect(detail?.contacts).toEqual([
        {
          id: expect.any(Number),
          kind: "phone",
          position: 0,
          operator: "velcom",
          imageHash: "image-1",
          value: "80291234567",
          valueRaw: "8 029 123-45-67",
          valid: true,
        },
      ]);
      expect(await repos.ocr.readCache("engine-a")).toEqual([
        { imageHash: "image-1", kind: "phone", text: "8 029 123-45-67" },
      ]);

      const inventory = await deviceSync.readInventory();
      expect(inventory.vacancies).toEqual([
        {
          externalId: "15_1001",
          lastSeenAt: "2026-12-10T10:00:00.000Z",
          contentHash: "hash-1",
          removedAt: null,
        },
      ]);
      expect(inventory.ocr).toEqual([
        { imageHash: "image-1", engine: "engine-a", valid: true, attempts: 1 },
      ]);

      const second = await deviceSync.applyOwnerPackage(incoming, NOW);
      expect(second).toMatchObject({ vacancies: 0, contacts: 0, ocr: 0 });
    });

    it("merges contacts and OCR rows by the design preferences", async () => {
      await deviceSync.applyOwnerPackage(
        pkg({ vacancies: [vacancyRow()], contacts: [contactRow()] }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({
          contacts: [
            contactRow({ value: "80291234567", valueRaw: "8 029 123-45-67", valid: true }),
          ],
        }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({ contacts: [contactRow({ value: "123", valueRaw: "123", valid: false })] }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({ contacts: [contactRow({ value: "999", valueRaw: "999", valid: true })] }),
        NOW,
      );
      const list = await repos.vacancies.list("all", NOW);
      expect(list[0]?.contacts[0]).toMatchObject({ value: "80291234567", valid: true });

      await deviceSync.applyOwnerPackage(
        pkg({ ocrCache: [ocrRow({ imageHash: "image-2", valid: false, text: "", attempts: 1 })] }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({ ocrCache: [ocrRow({ imageHash: "image-2", valid: false, text: "x", attempts: 2 })] }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({
          ocrCache: [
            ocrRow({ imageHash: "image-2", valid: true, text: "80291234567", attempts: 1 }),
          ],
        }),
        NOW,
      );
      await deviceSync.applyOwnerPackage(
        pkg({ ocrCache: [ocrRow({ imageHash: "image-2", valid: false, text: "", attempts: 3 })] }),
        NOW,
      );
      expect(
        (await repos.ocr.readCache("engine-a")).find((row) => row.imageHash === "image-2"),
      ).toEqual({ imageHash: "image-2", kind: "phone", text: "80291234567" });
    });

    it("lets a real row replace a local stub and never lets a stub overwrite a real row", async () => {
      await deviceSync.applyOwnerPackage(pkg({ stubs: [stub("15_1001")] }), NOW);
      const upgraded = await deviceSync.applyOwnerPackage(pkg({ vacancies: [vacancyRow()] }), NOW);
      expect(upgraded.vacancies).toBe(1);
      expect((await repos.vacancies.list("all", NOW))[0]).toMatchObject({
        title: "Продавец",
        descriptionText: "Описание",
      });

      const kept = await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [
            stub("15_1001", { title: "Заглушка", lastSeenAt: "2026-12-30T10:00:00.000Z" }),
          ],
        }),
        NOW,
      );
      expect(kept.stubs).toBe(0);
      expect((await repos.vacancies.list("all", NOW))[0]).toMatchObject({
        title: "Продавец",
        descriptionText: "Описание",
      });
    });

    it("sends only the catalogue rows asked for and everything in a full package", async () => {
      const prepared = await prepare({ externalId: "15_1001", contacts: twoPhones });
      await repos.vacancies.upsert(prepared, NOW);
      await deviceSync.applyOwnerPackage(
        pkg({
          stubs: [stub("15_2002")],
          state: [stateRow("15_2002", "2026-12-21T10:00:00.000Z")],
        }),
        NOW,
      );
      await repos.ocr.upsertCache({
        imageHash: "image-a",
        engine: "engine-a",
        kind: "phone",
        text: "80291234567",
        valid: true,
        createdAt: NOW.toISOString(),
      });
      await repos.ocr.upsertCache({
        imageHash: "image-b",
        engine: "engine-b",
        kind: "phone",
        text: "80291234567",
        valid: true,
        createdAt: NOW.toISOString(),
      });

      const full = await deviceSync.buildOwnerPackage({
        device: PC,
        onlyStubs: [],
        full: true,
        now: NOW,
      });
      expect(full.vacancies.map((row) => row.externalId)).toEqual(["15_1001"]);
      expect(full.vacancies[0]).toMatchObject({
        title: "Продавец",
        descriptionText: prepared.descriptionText,
        contentHash: prepared.contentHash,
      });
      expect(full.stubs.map((row) => row.externalId)).toEqual(["15_2002"]);
      expect(full.contacts.map((row) => row.imageHash).sort()).toEqual(
        prepared.contacts.map((row) => row.imageHash).sort(),
      );
      expect(full.ocrCache.map((row) => row.engine).sort()).toEqual(["engine-a", "engine-b"]);

      const partial = await deviceSync.buildOwnerPackage({
        device: PC,
        onlyStubs: ["15_2002"],
        vacancyIds: ["15_1001"],
        ocrKeys: [{ imageHash: "image-a", engine: "engine-a" }],
        now: NOW,
      });
      expect(partial.vacancies.map((row) => row.externalId)).toEqual(["15_1001"]);
      expect(partial.contacts).toHaveLength(prepared.contacts.length);
      expect(partial.ocrCache).toEqual([
        {
          imageHash: "image-a",
          engine: "engine-a",
          kind: "phone",
          text: "80291234567",
          valid: true,
          attempts: 1,
          createdAt: NOW.toISOString(),
        },
      ]);
      expect(partial.stubs.map((row) => row.externalId)).toEqual(["15_2002"]);

      const empty = await deviceSync.buildOwnerPackage({
        device: PC,
        onlyStubs: [],
        vacancyIds: [],
        ocrKeys: [],
        now: NOW,
      });
      expect(empty.vacancies).toEqual([]);
      expect(empty.contacts).toEqual([]);
      expect(empty.ocrCache).toEqual([]);
      expect(empty.stubs).toEqual([]);
    });

    it("replaces the catalogue and the images with the incoming package", async () => {
      await repos.vacancies.upsert(await prepare({ externalId: "15_1001" }), NOW);
      await deviceSync.applyOwnerPackage(
        pkg({
          vacancies: [vacancyRow({ externalId: "15_1001" })],
          contacts: [contactRow()],
          ocrCache: [ocrRow()],
        }),
        NOW,
      );
      await deviceSync.applyImages(
        [{ hash: "old-image", bytesBase64: Buffer.from("old").toString("base64") }],
        NOW,
      );
      const incoming = pkg({
        vacancies: [vacancyRow({ externalId: "15_2002", title: "Новая" })],
        contacts: [contactRow({ externalId: "15_2002", imageHash: "new-image" })],
        ocrCache: [ocrRow({ imageHash: "new-image", engine: "engine-b" })],
      });
      const summary = await deviceSync.applyOwnerPackage(incoming, NOW, { replace: true });
      expect(summary).toMatchObject({ vacancies: 1, contacts: 1, ocr: 1 });
      const list = await repos.vacancies.list("all", NOW);
      expect(list.map((row) => row.externalId)).toEqual(["15_2002"]);
      expect(await repos.ocr.readCache("engine-a")).toEqual([]);
      expect(await repos.ocr.readCache("engine-b")).toHaveLength(1);
      expect(await deviceSync.getImages(["old-image"])).toEqual([]);
      expect((await deviceSync.readInventory()).images).toEqual([]);
    });

    it("stores contact images once and reads them back as base64", async () => {
      const bytes = Buffer.from("png-bytes");
      expect(
        await deviceSync.applyImages(
          [{ hash: "image-1", bytesBase64: bytes.toString("base64") }],
          NOW,
        ),
      ).toBe(1);
      expect(
        await deviceSync.applyImages(
          [{ hash: "image-1", bytesBase64: bytes.toString("base64") }],
          NOW,
        ),
      ).toBe(0);
      expect(await deviceSync.getImages(["image-1", "missing"])).toEqual([
        { hash: "image-1", bytesBase64: bytes.toString("base64") },
      ]);
      expect((await deviceSync.readInventory()).images).toEqual(["image-1"]);
    });

    it("skips contacts of an unknown vacancy without dropping the package", async () => {
      const summary = await deviceSync.applyOwnerPackage(
        pkg({ contacts: [contactRow({ externalId: "15_9999", value: "1", valid: true })] }),
        NOW,
      );
      expect(summary.contacts).toBe(0);
      expect(await repos.vacancies.list("all", NOW)).toEqual([]);
    });
  });
}
