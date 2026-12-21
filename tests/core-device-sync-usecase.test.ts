import { describe, expect, it } from "vitest";

import {
  DEVICE_SYNC_PROTOCOL,
  type DeviceInfo,
  type TombstoneRow,
} from "../core/domain/device-sync";
import {
  assemblePackage,
  deviceSyncProtocolMismatch,
  missingIds,
  newestTombstone,
} from "../core/use-cases/device-sync";

const phone: DeviceInfo = { id: "phone-1", name: "realme", platform: "android" };
const now = new Date("2026-12-21T12:00:00.000Z");

describe("missingIds", () => {
  it("lists what the peer does not have", () => {
    expect(
      missingIds(
        {
          vacancies: [{ externalId: "15_2", lastSeenAt: "x", contentHash: "h", removedAt: null }],
          images: [],
          ocr: [],
          ownerUpdatedAt: null,
        },
        {
          vacancies: [
            { externalId: "15_1", lastSeenAt: "y", contentHash: "h", removedAt: null },
            { externalId: "15_2", lastSeenAt: "z", contentHash: "h", removedAt: null },
          ],
          images: [],
          ocr: [],
          ownerUpdatedAt: null,
        },
      ),
    ).toEqual(["15_1"]);
  });

  it("returns nothing when the peer has everything", () => {
    const mine = {
      vacancies: [{ externalId: "15_1", lastSeenAt: "y", contentHash: "h", removedAt: null }],
      images: [],
      ocr: [],
      ownerUpdatedAt: null,
    };
    expect(missingIds(mine, mine)).toEqual([]);
  });
});

describe("newestTombstone", () => {
  const rows: TombstoneRow[] = [
    { entity: "employer", key: "190000000", deletedAt: "2026-12-02T10:00:00.000Z" },
    { entity: "employer", key: "190000000", deletedAt: "2026-12-05T10:00:00.000Z" },
    { entity: "tag", key: "доставка", deletedAt: "2026-12-03T10:00:00.000Z" },
  ];

  it("picks the newest deletion for the same entity and key", () => {
    expect(newestTombstone(rows, "employer", "190000000")?.deletedAt).toBe(
      "2026-12-05T10:00:00.000Z",
    );
  });

  it("returns null when the entity was never deleted", () => {
    expect(newestTombstone(rows, "employer", "999")).toBeNull();
    expect(newestTombstone(rows, "vacancy-tag", "15_1:доставка")).toBeNull();
  });
});

describe("assemblePackage", () => {
  it("stamps the protocol, device and time on the collected parts", () => {
    const pkg = assemblePackage(
      phone,
      { stubs: [], state: [], hidden: [], tags: [], links: [], tombstones: [] },
      now,
    );
    expect(pkg).toEqual({
      protocol: DEVICE_SYNC_PROTOCOL,
      device: phone,
      generatedAt: "2026-12-21T12:00:00.000Z",
      stubs: [],
      vacancies: [],
      contacts: [],
      ocrCache: [],
      state: [],
      hidden: [],
      tags: [],
      links: [],
      tombstones: [],
    });
  });
});

describe("deviceSyncProtocolMismatch", () => {
  it("accepts matching protocol and schema versions", () => {
    expect(deviceSyncProtocolMismatch({ protocol: 1, schemaVersion: 2 }, { protocol: 1, schemaVersion: 2 })).toBeNull();
  });

  it("asks to update the app when the protocol or the schema differs", () => {
    expect(
      deviceSyncProtocolMismatch({ protocol: 2, schemaVersion: 2 }, { protocol: 1, schemaVersion: 2 }),
    ).toMatch(/Обновите приложение/);
    expect(
      deviceSyncProtocolMismatch({ protocol: 1, schemaVersion: 3 }, { protocol: 1, schemaVersion: 2 }),
    ).toMatch(/Обновите приложение/);
  });
});
