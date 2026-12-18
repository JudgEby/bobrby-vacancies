import { describe, expect, it } from "vitest";

import { detailBackHref } from "../lib/search";

describe("detailBackHref", () => {
  it("returns to the list tab the card was opened from", () => {
    expect(detailBackHref({ from: "all" })).toBe("/?tab=all");
  });

  it("keeps the search word and the tag filter", () => {
    expect(detailBackHref({ from: "all", q: "грузчик" })).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
    expect(detailBackHref({ from: "all", tags: "3.7", tagsMode: "any" })).toBe(
      "/?tab=all&tags=3.7&tagsMode=any",
    );
    expect(detailBackHref({ tagsMode: "untagged" })).toBe("/?tagsMode=untagged");
  });

  it("falls back to the default tab and drops a blank search", () => {
    expect(detailBackHref({ from: "bogus", q: "   " })).toBe("/");
    expect(detailBackHref({})).toBe("/");
  });
});
