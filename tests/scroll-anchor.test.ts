import { describe, expect, it } from "vitest";

import {
  ANCHOR_LIMIT,
  RESTORE_TTL_MS,
  firstVisibleIndex,
  memoryApplies,
  pickAnchors,
  restoreShift,
  type ScrollMemory,
} from "../lib/scroll-anchor";

/** Cards drawn every 100 px from `firstTop`, each 90 px tall. */
function column(firstTop: number, count: number): (index: number) => { top: number; bottom: number } {
  return (index) => ({
    top: firstTop + index * 100,
    bottom: firstTop + index * 100 + 90,
  });
}

function memory(overrides: Partial<ScrollMemory> = {}): ScrollMemory {
  return {
    anchors: [],
    scrollY: 0,
    href: "http://localhost:3000/?shown=120",
    at: 1000,
    ...overrides,
  };
}

describe("firstVisibleIndex", () => {
  it("picks the first card below the fold when the list starts at the top", () => {
    expect(firstVisibleIndex(4, column(0, 4), 0)).toBe(0);
  });

  it("skips the cards scrolled past, even a card half above the fold", () => {
    // Card 2 spans -30..60: its bottom is still below the fold's top edge.
    expect(firstVisibleIndex(4, (index) => ({ top: -30 + index * 100, bottom: 60 + index * 100 }), 0)).toBe(0);
    // Cards 0 and 1 are gone; card 2 starts at 170.
    expect(firstVisibleIndex(4, column(-330, 4), 0)).toBe(3);
  });

  it("finds nothing when every card has scrolled past the fold", () => {
    expect(firstVisibleIndex(4, column(-1000, 4), 0)).toBe(-1);
  });

  it("finds nothing in an empty list", () => {
    expect(firstVisibleIndex(0, column(0, 0), 0)).toBe(-1);
  });
});

describe("pickAnchors", () => {
  it("keeps the first cards in reading order, up to the limit", () => {
    const cards = Array.from({ length: 9 }, (_, index) => ({ id: index + 1, top: index * 100 }));
    expect(pickAnchors(cards)).toEqual([
      { id: 1, top: 0 },
      { id: 2, top: 100 },
      { id: 3, top: 200 },
      { id: 4, top: 300 },
      { id: 5, top: 400 },
    ]);
    expect(pickAnchors(cards)).toHaveLength(ANCHOR_LIMIT);
  });

  it("keeps a shorter list as it is", () => {
    expect(pickAnchors([{ id: 7, top: 12 }])).toEqual([{ id: 7, top: 12 }]);
  });
});

describe("restoreShift", () => {
  it("moves the page by the distance the top card travelled", () => {
    // The anchor sat 120 px below the fold's top and now sits 90 px: the list
    // grew by 30 px above it, so the page scrolls back by 30.
    expect(restoreShift([{ id: 5, top: 120 }], () => 90)).toBe(-30);
  });

  it("uses the first remembered card that is still on screen", () => {
    const tops = new Map([
      [7, 400],
      [8, 500],
    ]);
    // Card 5 left the tab; card 7 is the first survivor and now sits 40 px lower.
    expect(restoreShift([{ id: 5, top: 100 }, { id: 7, top: 360 }], (id) => tops.get(id) ?? null)).toBe(40);
  });

  it("returns nothing when no remembered card is on screen", () => {
    expect(restoreShift([{ id: 5, top: 100 }], () => null)).toBeNull();
  });

  it("returns nothing when there is nothing remembered", () => {
    expect(restoreShift([], () => 0)).toBeNull();
  });
});

describe("memoryApplies", () => {
  it("applies to the same address inside the window", () => {
    expect(memoryApplies(memory(), memory().href, 1000 + RESTORE_TTL_MS)).toBe(true);
  });

  it("ignores a different address: the owner switched tab or search", () => {
    expect(memoryApplies(memory(), "http://localhost:3000/?tab=all&shown=120", 1000)).toBe(false);
  });

  it("ignores a memory older than the window", () => {
    expect(memoryApplies(memory(), memory().href, 1000 + RESTORE_TTL_MS + 1)).toBe(false);
  });

  it("ignores an absent memory", () => {
    expect(memoryApplies(null, memory().href, 1000)).toBe(false);
  });
});
