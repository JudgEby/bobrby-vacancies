import { describe, expect, it } from "vitest";

import { tabHref, TAB_ORDER } from "../lib/list-page";
import {
  listAddressParams,
  matchesQuery,
  normaliseSearchText,
  parseSearchQuery,
  searchHref,
  SEARCH_MAX_LENGTH,
} from "../lib/search";

const row = {
  title: "Рабочий на складе",
  company: "ГрузСервис",
  contactName: "Пётр",
  descriptionText: "Требуется ГРУЗЧИК, погрузка коробок.",
};

describe("normaliseSearchText", () => {
  it("folds case, ё and whitespace", () => {
    expect(normaliseSearchText("  Пётр   ГРУЗЧИК \n")).toBe("петр грузчик");
  });
});

describe("parseSearchQuery", () => {
  it("trims, collapses spaces and takes the first value", () => {
    expect(parseSearchQuery("  грузчик   ")).toBe("грузчик");
    expect(parseSearchQuery(["грузчик", "сварщик"])).toBe("грузчик");
  });

  it("answers null for nothing, blank text and a missing value", () => {
    expect(parseSearchQuery(undefined)).toBeNull();
    expect(parseSearchQuery("")).toBeNull();
    expect(parseSearchQuery("   ")).toBeNull();
  });

  it("caps a very long address value", () => {
    expect(parseSearchQuery("я".repeat(500))).toHaveLength(SEARCH_MAX_LENGTH);
  });
});

describe("matchesQuery", () => {
  it("finds a word in any of the four fields", () => {
    expect(matchesQuery(row, "складе")).toBe(true);
    expect(matchesQuery(row, "грузсервис")).toBe(true);
    expect(matchesQuery(row, "петр")).toBe(true);
    expect(matchesQuery(row, "коробок")).toBe(true);
  });

  it("ignores case and finds a word inside a longer one", () => {
    expect(matchesQuery(row, "грузчик")).toBe(true);
    expect(matchesQuery(row, "ПОГРУЗКА")).toBe(true);
  });

  it("does not match a word that is not there", () => {
    expect(matchesQuery(row, "сварщик")).toBe(false);
  });

  it("treats a null company or contact name as an empty field", () => {
    expect(matchesQuery({ ...row, company: null, contactName: null }, "складе")).toBe(true);
  });
});

describe("list addresses", () => {
  it("leaves the default tab and an empty query out", () => {
    expect(searchHref("unmarked", null)).toBe("/");
  });

  it("names the tab and the query", () => {
    expect(searchHref("all", "грузчик")).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
    expect(searchHref("unmarked", "грузчик")).toBe(
      "/?q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
  });

  it("agrees with tabHref when nothing is searched", () => {
    for (const tab of TAB_ORDER) expect(searchHref(tab, null)).toBe(tabHref(tab));
  });

  it("exposes the same parameters for the feed to extend", () => {
    const params = listAddressParams("new", "грузчик");
    expect(params.get("tab")).toBe("new");
    expect(params.get("q")).toBe("грузчик");
  });
});
