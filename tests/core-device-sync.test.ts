import { describe, expect, it } from "vitest";

import {
  activeTagAliases,
  decodeTagAlias,
  encodeTagAlias,
  isNewer,
  pickHidden,
  pickLink,
  pickState,
  pickTag,
  tagAliasGroup,
  tombstoneKey,
  type HiddenRow,
  type LinkRow,
  type StateRow,
  type TagRow,
  type TombstoneRow,
} from "../core/domain/device-sync";
import type { VacancyStatus } from "../core/domain/models";

const state = (
  updatedAt: string,
  status: VacancyStatus = "favorite",
  note: string | null = null,
): StateRow => ({ externalId: "15_1001", status, note, updatedAt });

const tag: TagRow = {
  name: "Доставка",
  nameKey: "доставка",
  color: "blue",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

const grave = (entity: TombstoneRow["entity"], key: string, deletedAt: string): TombstoneRow => ({
  entity,
  key,
  deletedAt,
});

describe("isNewer", () => {
  it("compares ISO timestamps as strings", () => {
    expect(isNewer("2026-12-21T10:00:00.000Z", "2026-12-20T10:00:00.000Z")).toBe(true);
    expect(isNewer("2026-12-20T10:00:00.000Z", "2026-12-21T10:00:00.000Z")).toBe(false);
    expect(isNewer("2026-12-21T10:00:00.000Z", "2026-12-21T10:00:00.000Z")).toBe(false);
  });
});

describe("pickState", () => {
  it("keeps the later state row", () => {
    expect(
      pickState(state("2026-12-20T10:00:00.000Z"), state("2026-12-21T10:00:00.000Z", "responded"))
        .status,
    ).toBe("responded");
    expect(
      pickState(state("2026-12-21T10:00:00.000Z"), state("2026-12-20T10:00:00.000Z", "responded"))
        .status,
    ).toBe("favorite");
  });

  it("takes the remote row when the local one is absent", () => {
    const remote = state("2026-12-21T10:00:00.000Z", "hidden", "не звонить");
    expect(pickState(null, remote)).toEqual(remote);
  });

  it("keeps the local row when the timestamps are equal", () => {
    expect(
      pickState(
        state("2026-12-21T10:00:00.000Z", "favorite", "моя заметка"),
        state("2026-12-21T10:00:00.000Z", "responded", null),
      ).note,
    ).toBe("моя заметка");
  });

  it("lets an unmark travel", () => {
    expect(
      pickState(state("2026-12-20T10:00:00.000Z", "favorite"), state("2026-12-21T10:00:00.000Z", "none", null))
        .status,
    ).toBe("none");
  });
});

describe("pickTag", () => {
  it("keeps the later tag row", () => {
    const renamed = { ...tag, name: "Курьер", nameKey: "курьер", updatedAt: "2026-12-05T10:00:00.000Z" };
    expect(pickTag(tag, renamed, null)).toEqual(renamed);
    expect(pickTag(renamed, tag, null)).toEqual(renamed);
  });

  it("a newer tombstone deletes the tag", () => {
    const deleted = grave("tag", "доставка", "2026-12-02T10:00:00.000Z");
    expect(pickTag(tag, tag, deleted)).toBeNull();
    expect(pickTag(tag, tag, { ...deleted, deletedAt: "2026-11-30T10:00:00.000Z" })).not.toBeNull();
  });

  it("a tag created anew after the deletion loses to the newer tombstone only when the tombstone is newer than the tag", () => {
    const revived = { ...tag, createdAt: "2026-12-03T10:00:00.000Z", updatedAt: "2026-12-03T10:00:00.000Z" };
    expect(pickTag(null, revived, grave("tag", "доставка", "2026-12-02T10:00:00.000Z"))).toEqual(revived);
    expect(pickTag(null, revived, grave("tag", "доставка", "2026-12-04T10:00:00.000Z"))).toBeNull();
  });
});

describe("pickHidden", () => {
  const hidden: HiddenRow = {
    unp: "190000000",
    company: "ООО Ромашка",
    createdAt: "2026-12-03T10:00:00.000Z",
  };

  it("beats an older unhide tombstone", () => {
    expect(
      pickHidden(hidden, hidden, grave("employer", "190000000", "2026-12-02T10:00:00.000Z")),
    ).toEqual(hidden);
  });

  it("loses to a newer unhide tombstone", () => {
    expect(
      pickHidden(hidden, hidden, grave("employer", "190000000", "2026-12-04T10:00:00.000Z")),
    ).toBeNull();
  });

  it("keeps the later of two hides", () => {
    const newer = { ...hidden, createdAt: "2026-12-05T10:00:00.000Z" };
    expect(pickHidden(hidden, newer, null)).toEqual(newer);
    expect(pickHidden(newer, hidden, null)).toEqual(newer);
  });
});

describe("pickLink", () => {
  const link: LinkRow = { externalId: "15_1001", tagNameKey: "доставка", createdAt: "2026-12-03T10:00:00.000Z" };

  it("takes a link when nothing local or deleted stands against it", () => {
    expect(pickLink(null, link, null)).toEqual(link);
  });

  it("a newer vacancy-tag tombstone removes the link", () => {
    const key = tombstoneKey("vacancy-tag", "15_1001", "доставка");
    expect(key).toBe("15_1001:доставка");
    expect(pickLink(link, link, grave("vacancy-tag", key, "2026-12-04T10:00:00.000Z"))).toBeNull();
    expect(pickLink(link, link, grave("vacancy-tag", key, "2026-12-02T10:00:00.000Z"))).toEqual(link);
  });

  it("re-attaching after an older deletion keeps the link", () => {
    const again = { ...link, createdAt: "2026-12-05T10:00:00.000Z" };
    const key = tombstoneKey("vacancy-tag", "15_1001", "доставка");
    expect(pickLink(null, again, grave("vacancy-tag", key, "2026-12-04T10:00:00.000Z"))).toEqual(again);
  });
});

describe("tag rename aliases", () => {
  it("round-trips an alias and rejects foreign keys", () => {
    const key = encodeTagAlias("доставка", "курьер");
    expect(decodeTagAlias(key)).toEqual({ from: "доставка", to: "курьер" });
    expect(decodeTagAlias("plain-key")).toBeNull();
    expect(decodeTagAlias('["only-one"]')).toBeNull();
  });

  it("drops a rename pair once a new tag takes the old name", () => {
    const aliases = [
      { from: "доставка", to: "курьер", at: "2026-12-21T10:00:00.000Z" },
      { from: "склад", to: "склад-2", at: "2026-12-21T10:00:00.000Z" },
    ];
    const breaks = [{ from: "доставка", to: "курьер", at: "2026-12-21T11:00:00.000Z" }];
    expect(activeTagAliases(aliases, breaks)).toEqual([
      { from: "склад", to: "склад-2" },
    ]);
    expect(
      activeTagAliases(aliases, [
        { from: "доставка", to: "курьер", at: "2026-12-21T09:00:00.000Z" },
      ]),
    ).toHaveLength(2);
  });

  it("keeps a rename that happened again after the break", () => {
    const aliases = [{ from: "доставка", to: "курьер", at: "2026-12-21T12:00:00.000Z" }];
    const breaks = [{ from: "доставка", to: "курьер", at: "2026-12-21T11:00:00.000Z" }];
    expect(activeTagAliases(aliases, breaks)).toEqual([{ from: "доставка", to: "курьер" }]);
  });

  it("collects every equivalent name in both directions", () => {
    const pairs = [
      { from: "доставка", to: "курьер" },
      { from: "курьер", to: "развозка" },
      { from: "склад", to: "склад-2" },
    ];
    expect(tagAliasGroup("курьер", pairs).sort()).toEqual(["доставка", "курьер", "развозка"].sort());
    expect(tagAliasGroup("склад", pairs).sort()).toEqual(["склад", "склад-2"].sort());
  });
});

describe("tombstoneKey", () => {
  it("uses the plain key for employers and tags and a colon pair for links", () => {
    expect(tombstoneKey("employer", "190000000")).toBe("190000000");
    expect(tombstoneKey("tag", "", "доставка")).toBe("доставка");
    expect(tombstoneKey("vacancy-tag", "15_1001", "доставка")).toBe("15_1001:доставка");
  });
});
