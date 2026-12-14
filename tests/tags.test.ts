import { describe, expect, it } from "vitest";

import {
  TAG_COLORS,
  TAG_COLOR_LABEL,
  TAG_NAME_MAX,
  TAG_NAME_TAKEN_MESSAGE,
  isTagColor,
  normaliseTagName,
  sortTags,
  tagErrorMessage,
  tagNameKey,
} from "../lib/tags";

describe("the palette", () => {
  it("offers exactly the eight palette keys", () => {
    expect(TAG_COLORS).toEqual([
      "green",
      "ochre",
      "blue",
      "violet",
      "teal",
      "rose",
      "brown",
      "grey",
    ]);
    expect(TAG_COLORS.every((key) => TAG_COLOR_LABEL[key].length > 0)).toBe(true);
  });

  it("accepts only palette keys", () => {
    expect(isTagColor("green")).toBe(true);
    expect(isTagColor("#2f6f4f")).toBe(false);
    expect(isTagColor(undefined)).toBe(false);
  });
});

describe("a tag's name", () => {
  it("collapses spaces, trims and caps a name", () => {
    expect(normaliseTagName("  Доставка   у  дома ")).toBe("Доставка у дома");
    expect(normaliseTagName("я".repeat(40))).toHaveLength(TAG_NAME_MAX);
  });

  it("folds case and ё into the duplicate key", () => {
    expect(tagNameKey("Доставка")).toBe(tagNameKey("доставка"));
    expect(tagNameKey("Ещё")).toBe(tagNameKey("еще"));
  });

  it("sorts Russian names alphabetically, ё beside е", () => {
    expect(
      sortTags([{ name: "Склад" }, { name: "Ёлка" }, { name: "Доставка" }]).map((tag) => tag.name),
    ).toEqual(["Доставка", "Ёлка", "Склад"]);
  });
});

describe("tagErrorMessage", () => {
  it("words a failure for the owner", () => {
    expect(tagErrorMessage(409)).toBe(TAG_NAME_TAKEN_MESSAGE);
    expect(tagErrorMessage(404)).toContain("исчезли");
    expect(tagErrorMessage(500)).toContain("Попробуйте");
  });
});
