import { describe, expect, it } from "vitest";

import {
  SWEEP_GUARD_MS,
  clearSelection,
  emptySelection,
  pruneSelection,
  selectRange,
  sweepApplies,
  sweepHeld,
  toggleCard,
} from "../lib/selection";

const picked = (state: { ids: ReadonlySet<number> }): number[] =>
  [...state.ids].sort((a, b) => a - b);

describe("toggleCard", () => {
  it("picks a card and makes it the anchor", () => {
    const state = toggleCard(emptySelection(), 7);
    expect(picked(state)).toEqual([7]);
    expect(state.anchor).toBe(7);
  });

  it("unpicks a card already picked", () => {
    expect(picked(toggleCard(toggleCard(emptySelection(), 7), 7))).toEqual([]);
  });

  it("leaves the other picks alone", () => {
    const state = toggleCard(toggleCard(emptySelection(), 3), 9);
    expect(picked(state)).toEqual([3, 9]);
    expect(state.anchor).toBe(9);
  });
});

describe("selectRange", () => {
  const order = [3, 9, 14, 20, 31];

  it("picks every card between the anchor and the target, both included", () => {
    const state = selectRange(toggleCard(emptySelection(), 9), order, 20);
    expect(picked(state)).toEqual([9, 14, 20]);
  });

  it("walks backwards as well", () => {
    const state = selectRange(toggleCard(emptySelection(), 20), order, 9);
    expect(picked(state)).toEqual([9, 14, 20]);
  });

  it("replaces a pick that lies outside the range, the way a file manager does", () => {
    const state = selectRange(toggleCard(toggleCard(emptySelection(), 31), 3), order, 14);
    expect(picked(state)).toEqual([3, 9, 14]);
  });

  it("picks only the pressed card when there is no anchor in this list", () => {
    const state = selectRange(toggleCard(emptySelection(), 99), order, 14);
    expect(picked(state)).toEqual([14]);
    expect(state.anchor).toBe(14);
  });

  it("picks only the pressed card when nothing was picked before", () => {
    const state = selectRange(emptySelection(), order, 14);
    expect(picked(state)).toEqual([14]);
    expect(state.anchor).toBe(14);
  });

  it("keeps the anchor of a range so a second Shift press measures from the same card", () => {
    const first = selectRange(toggleCard(emptySelection(), 9), order, 20);
    expect(selectRange(first, order, 31).anchor).toBe(9);
  });
});

describe("clearSelection", () => {
  it("drops every pick and the anchor", () => {
    const state = clearSelection(toggleCard(emptySelection(), 7));
    expect(picked(state)).toEqual([]);
    expect(state.anchor).toBeNull();
  });
});

describe("sweepApplies", () => {
  it("lets a card that was never toggled through", () => {
    expect(sweepApplies(undefined, 1000)).toBe(true);
  });

  it("blocks the opposite toggle inside the guard window", () => {
    expect(sweepApplies(1000, 1000 + SWEEP_GUARD_MS - 1)).toBe(false);
  });

  it("allows it once the window has passed", () => {
    expect(sweepApplies(1000, 1000 + SWEEP_GUARD_MS)).toBe(true);
  });
});

describe("sweepHeld", () => {
  it("is true only while the right button is down", () => {
    expect(sweepHeld(2)).toBe(true);
    expect(sweepHeld(6)).toBe(true);
    expect(sweepHeld(0)).toBe(false);
    expect(sweepHeld(1)).toBe(false);
  });
});

describe("pruneSelection", () => {
  it("drops a picked card that left the list and forgets an anchor that went with it", () => {
    const state = toggleCard(toggleCard(emptySelection(), 3), 9);
    const pruned = pruneSelection(state, new Set([3]));
    expect(picked(pruned)).toEqual([3]);
    expect(pruned.anchor).toBeNull();
  });

  it("keeps an anchor whose card is still in the list", () => {
    const state = toggleCard(toggleCard(emptySelection(), 3), 9);
    expect(pruneSelection(state, new Set([9])).anchor).toBe(9);
  });

  it("returns the very same object while every pick is still there", () => {
    const state = toggleCard(emptySelection(), 3);
    expect(pruneSelection(state, new Set([3, 9]))).toBe(state);
  });
});
