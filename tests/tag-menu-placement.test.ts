import { describe, expect, it } from "vitest";

import { placeTagMenu } from "../lib/tag-menu-placement";

// Viewport 800 px tall, gap 6 px between anchor bottom and menu top,
// 8 px edge margin: below = 800 - anchorBottom - 6 - 8, above = anchorTop - 6 - 8.
describe("placeTagMenu", () => {
  it("opens downward with no height cap when it fits below", () => {
    expect(
      placeTagMenu({
        anchorTop: 200,
        anchorBottom: 240,
        gap: 6,
        menuHeight: 300,
        viewportHeight: 800,
      }),
    ).toEqual({ side: "down", maxHeight: null });
  });

  it("flips upward when the menu does not fit below but fits above", () => {
    // below = 800 - 660 - 6 - 8 = 126 < 300; above = 620 - 6 - 8 = 606 >= 300
    expect(
      placeTagMenu({
        anchorTop: 620,
        anchorBottom: 660,
        gap: 6,
        menuHeight: 300,
        viewportHeight: 800,
      }),
    ).toEqual({ side: "up", maxHeight: null });
  });

  it("flips upward and caps the height to the room above when it fits on neither side", () => {
    // below = 800 - 490 - 6 - 8 = 296; above = 450 - 6 - 8 = 436
    expect(
      placeTagMenu({
        anchorTop: 450,
        anchorBottom: 490,
        gap: 6,
        menuHeight: 500,
        viewportHeight: 800,
      }),
    ).toEqual({ side: "up", maxHeight: 436 });
  });

  it("stays downward and caps the height when only the room below is larger", () => {
    // viewport 500: below = 500 - 160 - 6 - 8 = 326; above = 120 - 6 - 8 = 106
    expect(
      placeTagMenu({
        anchorTop: 120,
        anchorBottom: 160,
        gap: 6,
        menuHeight: 700,
        viewportHeight: 500,
      }),
    ).toEqual({ side: "down", maxHeight: 326 });
  });

  it("keeps the menu readable in a tiny window, choosing the roomier side", () => {
    // viewport 120: below = 120 - 80 - 6 - 8 = 26; above = 50 - 6 - 8 = 36
    expect(
      placeTagMenu({
        anchorTop: 50,
        anchorBottom: 80,
        gap: 6,
        menuHeight: 300,
        viewportHeight: 120,
      }),
    ).toEqual({ side: "up", maxHeight: 96 });
  });

  it("treats an exact fit below as fitting", () => {
    // below = 800 - 240 - 6 - 8 = 546
    expect(
      placeTagMenu({
        anchorTop: 200,
        anchorBottom: 240,
        gap: 6,
        menuHeight: 546,
        viewportHeight: 800,
      }),
    ).toEqual({ side: "down", maxHeight: null });
  });

  it("treats an exact fit above as fitting", () => {
    // above = 620 - 6 - 8 = 606
    expect(
      placeTagMenu({
        anchorTop: 620,
        anchorBottom: 660,
        gap: 6,
        menuHeight: 606,
        viewportHeight: 800,
      }),
    ).toEqual({ side: "up", maxHeight: null });
  });

  it("uses the measured gap, so a larger text scale moves the anchor further", () => {
    // gap = 10: below = 800 - 240 - 10 - 8 = 542 < 546; above = 200 - 10 - 8 = 182
    expect(
      placeTagMenu({
        anchorTop: 200,
        anchorBottom: 240,
        gap: 10,
        menuHeight: 546,
        viewportHeight: 800,
      }),
    ).toEqual({ side: "down", maxHeight: 542 });
  });

  it("scales the height floor with the text size", () => {
    // The same tiny window, but the root font is 24 px so 6rem is 144 px.
    expect(
      placeTagMenu({
        anchorTop: 50,
        anchorBottom: 80,
        gap: 6,
        menuHeight: 300,
        viewportHeight: 120,
        minHeight: 144,
      }),
    ).toEqual({ side: "up", maxHeight: 144 });
  });
});
