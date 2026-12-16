import { describe, expect, it } from "vitest";

import {
  EMPTY_TAG_FILTER,
  TAG_FILTER_MAX,
  UNTAGGED_TAG_FILTER,
  isTagFilterActive,
  parseTagFilter,
  tagFilterParams,
  withTag,
  withTagMode,
} from "../lib/tag-filter";

describe("parseTagFilter", () => {
  it("reads dot-separated ids, sorts and dedupes them", () => {
    expect(parseTagFilter("7.3.7", undefined)).toEqual({ ids: [3, 7], mode: "all" });
  });

  it("reads repeated parameters as one list", () => {
    expect(parseTagFilter(["7", "3"], undefined).ids).toEqual([3, 7]);
  });

  it("drops junk, zeroes and negatives", () => {
    expect(parseTagFilter("abc.-1.0.2.5.5", undefined).ids).toEqual([2, 5]);
    expect(parseTagFilter(undefined, undefined)).toEqual(EMPTY_TAG_FILTER);
  });

  it("caps the selection", () => {
    const many = Array.from({ length: 100 }, (_, index) => index + 1).join(".");
    expect(parseTagFilter(many, "any").ids).toHaveLength(TAG_FILTER_MAX);
  });

  it("reads the mode, defaulting to all and rejecting anything else", () => {
    expect(parseTagFilter("1", "any").mode).toBe("any");
    expect(parseTagFilter("1", "none").mode).toBe("none");
    expect(parseTagFilter("1", "ANY").mode).toBe("all");
    expect(parseTagFilter("1", undefined).mode).toBe("all");
  });
});

describe("the filter's own rules", () => {
  it("toggles one tag and keeps the list sorted", () => {
    expect(withTag({ ids: [3], mode: "all" }, 7)).toEqual({ ids: [3, 7], mode: "all" });
    expect(withTag({ ids: [3, 7], mode: "any" }, 3)).toEqual({ ids: [7], mode: "any" });
  });

  it("names itself in the address only when something is selected", () => {
    expect(tagFilterParams(EMPTY_TAG_FILTER).toString()).toBe("");
    expect(tagFilterParams({ ids: [3, 7], mode: "any" }).toString()).toBe("tags=3.7&tagsMode=any");
    expect(tagFilterParams({ ids: [3], mode: "none" }).toString()).toBe("tags=3&tagsMode=none");
    expect(tagFilterParams({ ids: [3], mode: "all" }).toString()).toBe("tags=3");
  });

  it("knows when it is active", () => {
    expect(isTagFilterActive(EMPTY_TAG_FILTER)).toBe(false);
    expect(isTagFilterActive({ ids: [1], mode: "all" })).toBe(true);
  });

  it("reads the untagged mode without any selection", () => {
    expect(parseTagFilter(undefined, "untagged")).toEqual(UNTAGGED_TAG_FILTER);
    expect(parseTagFilter("3.7", "untagged")).toEqual(UNTAGGED_TAG_FILTER);
    expect(tagFilterParams(UNTAGGED_TAG_FILTER).toString()).toBe("tagsMode=untagged");
    expect(isTagFilterActive(UNTAGGED_TAG_FILTER)).toBe(true);
  });

  it("leaves the untagged mode for the first tag pressed", () => {
    expect(withTag(UNTAGGED_TAG_FILTER, 7)).toEqual({ ids: [7], mode: "all" });
  });

  it("keeps the untagged mode out of the mode switch's type", () => {
    // @ts-expect-error the untagged chip is its own toggle, never a mode switch target
    expect(withTagMode({ ids: [1], mode: "all" }, "untagged")).toEqual({ ids: [1], mode: "untagged" });
  });

  it("switches the mode without touching the selection", () => {
    expect(withTagMode({ ids: [1, 2], mode: "all" }, "any")).toEqual({ ids: [1, 2], mode: "any" });
    expect(withTagMode({ ids: [1], mode: "all" }, "none")).toEqual({ ids: [1], mode: "none" });
  });
});
