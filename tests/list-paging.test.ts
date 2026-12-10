import { describe, expect, it } from "vitest";

import {
  addressDepth,
  lastVisibleIndex,
  MAX_PAGE_SIZE,
  nextPage,
  PAGE_SIZE,
  parseLimit,
  parseOffset,
  resolveShown,
} from "../lib/list-paging";

describe("addressDepth", () => {
  it("keeps one page at the top of a long tab", () => {
    expect(addressDepth(5, 910)).toBe(60);
    expect(addressDepth(0, 910)).toBe(60);
  });

  it("covers a card that sits on the page boundary", () => {
    expect(addressDepth(60, 910)).toBe(60);
    expect(addressDepth(61, 910)).toBe(120);
  });

  it("follows the viewport into the middle", () => {
    expect(addressDepth(503, 910)).toBe(540);
    expect(addressDepth(540, 910)).toBe(540);
  });

  it("never asks for more than the tab holds", () => {
    expect(addressDepth(910, 910)).toBe(910);
    expect(addressDepth(5000, 910)).toBe(910);
  });

  it("keeps one page for a tab shorter than a page", () => {
    expect(addressDepth(45, 45)).toBe(60);
  });
});

describe("lastVisibleIndex", () => {
  const tops = (values: number[]) => (index: number) => values[index];

  it("finds the lowest card above the fold", () => {
    expect(lastVisibleIndex(3, tops([0, 100, 200]), 800)).toBe(2);
    expect(lastVisibleIndex(3, tops([0, 100, 200]), 100)).toBe(1);
  });

  it("counts a card whose top sits exactly on the fold", () => {
    expect(lastVisibleIndex(3, tops([0, 800, 900]), 800)).toBe(1);
  });

  it("answers -1 when nothing is visible", () => {
    expect(lastVisibleIndex(0, tops([]), 800)).toBe(-1);
    expect(lastVisibleIndex(2, tops([900, 1000]), 800)).toBe(-1);
  });
});

describe("resolveShown", () => {
  it("starts at one page", () => {
    expect(resolveShown(undefined, 910)).toBe(PAGE_SIZE);
    expect(resolveShown("", 910)).toBe(PAGE_SIZE);
  });

  it("keeps a deeper depth from the address", () => {
    expect(resolveShown("180", 910)).toBe(180);
    expect(resolveShown(["240", "60"], 910)).toBe(240);
  });

  it("never goes below one page and never past the tab", () => {
    expect(resolveShown("10", 910)).toBe(PAGE_SIZE);
    expect(resolveShown("5000", 910)).toBe(910);
    expect(resolveShown("120", 4)).toBe(PAGE_SIZE);
    expect(resolveShown(undefined, 0)).toBe(PAGE_SIZE);
  });

  it("falls back to one page for junk", () => {
    for (const raw of ["abc", "-5", "0", "1.5"]) expect(resolveShown(raw, 910)).toBe(PAGE_SIZE);
  });
});

describe("parseOffset", () => {
  it("reads a missing offset as the start", () => {
    expect(parseOffset(null)).toBe(0);
    expect(parseOffset("")).toBe(0);
    expect(parseOffset("0")).toBe(0);
    expect(parseOffset("60")).toBe(60);
  });

  it("rejects junk", () => {
    for (const raw of ["abc", "-1", "1.5"]) expect(parseOffset(raw)).toBeNull();
  });

  it("rejects values SQLite cannot bind", () => {
    for (const raw of ["10000000000000000000", "9007199254740992", "0x10", "1e2", "+60", " 60"])
      expect(parseOffset(raw)).toBeNull();
  });
});

describe("parseLimit", () => {
  it("defaults to a page and clamps the ceiling", () => {
    expect(parseLimit(null)).toBe(PAGE_SIZE);
    expect(parseLimit("20")).toBe(20);
    expect(parseLimit("500")).toBe(MAX_PAGE_SIZE);
  });

  it("rejects junk and zero", () => {
    for (const raw of ["abc", "0", "-3", "1.5"]) expect(parseLimit(raw)).toBeNull();
  });
});

describe("nextPage", () => {
  const row = (id: number) => ({ id, title: `Вакансия ${id}` });
  const shown = [row(1), row(2)];

  it("appends the rows the window brought that are not on screen", () => {
    expect(
      nextPage({ shown, knownTotal: 5, offset: 2, items: [row(2), row(3), row(4)], total: 5 }),
    ).toEqual({ kind: "append", add: [row(3), row(4)], total: 5 });
  });

  it("ends when nothing new arrives and the tab did not grow", () => {
    expect(
      nextPage({ shown, knownTotal: 2, offset: 2, items: [row(1), row(2)], total: 2 }),
    ).toEqual({ kind: "end" });
  });

  it("looks past rows a crawl inserted above the window", () => {
    expect(
      nextPage({ shown, knownTotal: 2, offset: 2, items: [row(1), row(2)], total: 42 }),
    ).toEqual({ kind: "retry", offset: 42, total: 42 });
  });

  it("ends when rows above were hidden and the tail came back known", () => {
    expect(
      nextPage({ shown, knownTotal: 10, offset: 2, items: [row(1), row(2)], total: 9 }),
    ).toEqual({ kind: "end" });
  });
});
