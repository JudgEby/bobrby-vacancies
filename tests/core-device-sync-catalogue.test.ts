import { describe, expect, it } from "vitest";

import {
  STUB_HASH,
  pickContact,
  pickOcrCache,
  pickVacancy,
  type ContactRow,
  type DeviceInfo,
  type OcrCacheRow,
  type SyncInventory,
  type VacancyRow,
} from "../core/domain/device-sync";
import {
  assemblePackage,
  missingImageHashes,
  missingOcrKeys,
  missingVacancyIds,
} from "../core/use-cases/device-sync";

const NOW = new Date("2026-12-21T12:00:00.000Z");
const PHONE: DeviceInfo = { id: "phone-1", name: "realme", platform: "android" };

function vacancy(overrides: Partial<VacancyRow> = {}): VacancyRow {
  return {
    externalId: "15_1001",
    url: "https://bobr.by/job/vacancy/15_1001.html",
    title: "Продавец",
    descriptionHtml: "<p>Описание</p>",
    descriptionText: "Описание",
    salaryRaw: null,
    contactName: null,
    company: "ООО Тест",
    companyUrl: null,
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

const stubVacancy = (overrides: Partial<VacancyRow> = {}): VacancyRow =>
  vacancy({
    descriptionHtml: "",
    descriptionText: "",
    contentHash: STUB_HASH,
    ...overrides,
  });

function contact(overrides: Partial<ContactRow> = {}): ContactRow {
  return {
    externalId: "15_1001",
    kind: "phone",
    position: 0,
    operator: null,
    imageHash: "img-1",
    value: null,
    valueRaw: null,
    valid: false,
    ...overrides,
  };
}

function ocr(overrides: Partial<OcrCacheRow> = {}): OcrCacheRow {
  return {
    imageHash: "img-1",
    engine: "engine-a",
    kind: "phone",
    text: "8 029 123-45-67",
    valid: true,
    attempts: 1,
    createdAt: "2026-12-10T10:00:00.000Z",
    ...overrides,
  };
}

function inventory(overrides: Partial<SyncInventory> = {}): SyncInventory {
  return {
    vacancies: [],
    images: [],
    ocr: [],
    ownerUpdatedAt: null,
    ...overrides,
  };
}

describe("pickVacancy", () => {
  it("returns the remote row when there is no local row", () => {
    const remote = vacancy();
    expect(pickVacancy(null, remote)).toEqual(remote);
  });

  it("keeps the row with the newer lastSeenAt and the earliest firstSeenAt", () => {
    const local = vacancy({ title: "Старое", firstSeenAt: "2026-12-10T10:00:00.000Z" });
    const remote = vacancy({
      title: "Новое",
      lastSeenAt: "2026-12-20T10:00:00.000Z",
      firstSeenAt: "2026-12-05T10:00:00.000Z",
    });
    const picked = pickVacancy(local, remote);
    expect(picked.title).toBe("Новое");
    expect(picked.firstSeenAt).toBe("2026-12-05T10:00:00.000Z");
    expect(pickVacancy(remote, local).title).toBe("Новое");
  });

  it("never lets a stub replace a real row, whatever the timestamps say", () => {
    const real = vacancy({ title: "Настоящая", lastSeenAt: "2026-12-10T10:00:00.000Z" });
    const stub = stubVacancy({ title: "Заглушка", lastSeenAt: "2026-12-30T10:00:00.000Z" });
    expect(pickVacancy(real, stub)).toEqual(real);
    expect(pickVacancy(stub, real)).toEqual(real);
  });

  it("clears removedAt when the newer incoming row was seen alive after the local removal", () => {
    const local = vacancy({
      lastSeenAt: "2026-12-10T10:00:00.000Z",
      removedAt: "2026-12-11T10:00:00.000Z",
    });
    const remote = vacancy({
      lastSeenAt: "2026-12-12T10:00:00.000Z",
      removedAt: null,
    });
    expect(pickVacancy(local, remote).removedAt).toBeNull();
  });

  it("keeps the newer row's own removedAt when that row is archived", () => {
    const local = vacancy({
      lastSeenAt: "2026-12-10T10:00:00.000Z",
      removedAt: "2026-12-11T10:00:00.000Z",
    });
    const archivedAgain = vacancy({
      lastSeenAt: "2026-12-12T10:00:00.000Z",
      removedAt: "2026-12-13T10:00:00.000Z",
    });
    expect(pickVacancy(local, archivedAgain).removedAt).toBe("2026-12-13T10:00:00.000Z");
  });

  it("keeps removedAt when the incoming row is older than the local removal", () => {
    const local = vacancy({
      lastSeenAt: "2026-12-10T10:00:00.000Z",
      removedAt: "2026-12-20T10:00:00.000Z",
    });
    const older = vacancy({
      lastSeenAt: "2026-12-10T10:00:00.000Z",
      removedAt: null,
    });
    expect(pickVacancy(local, older).removedAt).toBe("2026-12-20T10:00:00.000Z");
  });
});

describe("pickContact", () => {
  it("prefers a non-null value over a null one", () => {
    const empty = contact();
    const filled = contact({ value: "80291234567", valueRaw: "8 029 123-45-67", valid: true });
    expect(pickContact(empty, filled).value).toBe("80291234567");
    expect(pickContact(filled, empty).value).toBe("80291234567");
  });

  it("prefers a valid value over an invalid one", () => {
    const invalid = contact({ value: "123", valueRaw: "123", valid: false });
    const valid = contact({ value: "80291234567", valueRaw: "8 029 123-45-67", valid: true });
    expect(pickContact(invalid, valid).valid).toBe(true);
    expect(pickContact(valid, invalid).valid).toBe(true);
  });

  it("keeps the local row on a tie and when both values are null", () => {
    const local = contact({ value: "local", valueRaw: "local", valid: true });
    const remote = contact({ value: "remote", valueRaw: "remote", valid: true });
    expect(pickContact(local, remote)).toEqual(local);
    const emptyLocal = contact();
    const emptyRemote = contact({ valid: true });
    expect(pickContact(emptyLocal, emptyRemote)).toEqual(emptyLocal);
  });

  it("returns the remote row when there is no local row", () => {
    const remote = contact({ value: "80291234567", valid: true });
    expect(pickContact(null, remote)).toEqual(remote);
  });
});

describe("pickOcrCache", () => {
  it("prefers valid over invalid, even with fewer attempts", () => {
    const valid = ocr({ valid: true, attempts: 1 });
    const invalid = ocr({ valid: false, text: "", attempts: 3 });
    expect(pickOcrCache(invalid, valid).valid).toBe(true);
    expect(pickOcrCache(valid, invalid).valid).toBe(true);
  });

  it("when both are invalid, the higher attempts count wins", () => {
    const local = ocr({ valid: false, text: "", attempts: 1 });
    const remote = ocr({ valid: false, text: "x", attempts: 2 });
    expect(pickOcrCache(local, remote).attempts).toBe(2);
    expect(pickOcrCache(remote, local).attempts).toBe(2);
  });

  it("keeps the local row on a tie and returns remote when there is no local row", () => {
    const local = ocr({ text: "local" });
    const remote = ocr({ text: "remote" });
    expect(pickOcrCache(local, remote)).toEqual(local);
    expect(pickOcrCache(null, remote)).toEqual(remote);
  });
});

describe("catalogue selection", () => {
  it("sends real vacancies the peer lacks or has only as a stub, never stubs", () => {
    const peer = inventory({
      vacancies: [
        { externalId: "15_1", lastSeenAt: "x", contentHash: "h", removedAt: null },
        { externalId: "15_2", lastSeenAt: "x", contentHash: STUB_HASH, removedAt: null },
      ],
    });
    const mine = inventory({
      vacancies: [
        { externalId: "15_1", lastSeenAt: "x", contentHash: "h", removedAt: null },
        { externalId: "15_2", lastSeenAt: "x", contentHash: "h2", removedAt: null },
        { externalId: "15_3", lastSeenAt: "x", contentHash: "h3", removedAt: null },
        { externalId: "15_4", lastSeenAt: "x", contentHash: STUB_HASH, removedAt: null },
      ],
    });
    expect(missingVacancyIds(peer, mine)).toEqual(["15_2", "15_3"]);
  });

  it("lists only images and OCR rows the peer lacks or has in a weaker state", () => {
    const peer = inventory({
      images: ["img-1"],
      ocr: [
        { imageHash: "img-1", engine: "e", valid: true, attempts: 1 },
        { imageHash: "img-2", engine: "e", valid: false, attempts: 2 },
        { imageHash: "img-3", engine: "e", valid: false, attempts: 2 },
        { imageHash: "img-4", engine: "e", valid: false, attempts: 2 },
      ],
    });
    const mine = inventory({
      images: ["img-1", "img-2", "img-3"],
      ocr: [
        { imageHash: "img-1", engine: "e", valid: true, attempts: 1 },
        { imageHash: "img-2", engine: "e", valid: false, attempts: 2 },
        { imageHash: "img-3", engine: "e", valid: false, attempts: 3 },
        { imageHash: "img-4", engine: "e", valid: true, attempts: 1 },
        { imageHash: "img-5", engine: "e", valid: true, attempts: 1 },
      ],
    });
    expect(missingImageHashes(peer, mine)).toEqual(["img-2", "img-3"]);
    expect(missingOcrKeys(peer, mine)).toEqual([
      { imageHash: "img-3", engine: "e" },
      { imageHash: "img-4", engine: "e" },
      { imageHash: "img-5", engine: "e" },
    ]);
  });

  it("sends nothing when the two inventories match", () => {
    const same = inventory({
      vacancies: [{ externalId: "15_1", lastSeenAt: "x", contentHash: "h", removedAt: null }],
      images: ["img-1"],
      ocr: [{ imageHash: "img-1", engine: "e", valid: true, attempts: 1 }],
    });
    expect(missingVacancyIds(same, same)).toEqual([]);
    expect(missingImageHashes(same, same)).toEqual([]);
    expect(missingOcrKeys(same, same)).toEqual([]);
  });
});

describe("assemblePackage", () => {
  it("includes the catalogue arrays, empty when none were collected", () => {
    const pkg = assemblePackage(
      PHONE,
      { stubs: [], state: [], hidden: [], tags: [], links: [], tombstones: [] },
      NOW,
    );
    expect(pkg.vacancies).toEqual([]);
    expect(pkg.contacts).toEqual([]);
    expect(pkg.ocrCache).toEqual([]);
  });
});
