import { describe, expect, it } from "vitest";

import { tabHref, TAB_ORDER } from "../lib/list-page";
import { EMPTY_TAG_FILTER, UNTAGGED_TAG_FILTER } from "../lib/tag-filter";
import {
  depthHref,
  listAddressParams,
  listApiParams,
  matchesQuery,
  normaliseSearchText,
  parseSearchQuery,
  searchHref,
  searchTarget,
  SEARCH_MAX_LENGTH,
  tagFilterHref,
  type ListFilters,
} from "../lib/search";

/** The same address with no tags: the shape every helper now takes. */
function plain(tab: ListFilters["tab"], query: string | null): ListFilters {
  return { tab, query, filter: EMPTY_TAG_FILTER };
}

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
    expect(searchHref(plain("unmarked", null))).toBe("/");
  });

  it("names the tab and the query", () => {
    expect(searchHref(plain("all", "грузчик"))).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
    expect(searchHref(plain("unmarked", "грузчик"))).toBe(
      "/?q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
  });

  it("agrees with tabHref when nothing is searched", () => {
    for (const tab of TAB_ORDER) expect(searchHref(plain(tab, null))).toBe(tabHref(tab));
  });

  it("exposes the same parameters for the feed to extend", () => {
    const params = listAddressParams(plain("new", "грузчик"));
    expect(params.get("tab")).toBe("new");
    expect(params.get("q")).toBe("грузчик");
  });
});

describe("addresses the feed builds", () => {
  it("asks the list route with the tab, the word and the window", () => {
    const params = listApiParams(plain("all", "грузчик"), 60, 60);
    expect(params.get("tab")).toBe("all");
    expect(params.get("q")).toBe("грузчик");
    expect(params.get("offset")).toBe("60");
    expect(params.get("limit")).toBe("60");
  });

  it("leaves the word out of the request when nothing is searched", () => {
    expect(listApiParams(plain("all", null), 0, 60).has("q")).toBe(false);
  });

  it("writes the depth together with the search word", () => {
    expect(depthHref(plain("all", "грузчик"), 120)).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&shown=120",
    );
    expect(depthHref(plain("unmarked", null), 60)).toBe("/?shown=60");
  });

  it("asks for a new address only when it differs from the live one", () => {
    expect(searchTarget(plain("all", "грузчик"), "грузчик", "/?tab=all")).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
    expect(
      searchTarget(plain("all", "грузчик"), "грузчик", "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA"),
    ).toBeNull();
    expect(searchTarget(plain("all", "грузчик"), "грузчик", "/?tab=all&q=%D1%81%D0%B2%D0%B0%D1%80%D1%89%D0%B8%D0%BA")).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
  });
});

describe("addresses that carry the tag filter", () => {
  it("carries it in every list address", () => {
    const filters: ListFilters = { tab: "all", query: "грузчик", filter: { ids: [3, 7], mode: "any" } };
    expect(searchHref(filters)).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&tags=3.7&tagsMode=any",
    );
    expect(depthHref(filters, 120)).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&tags=3.7&tagsMode=any&shown=120",
    );
    expect(listApiParams(filters, 0, 60).get("tags")).toBe("3.7");
    expect(listApiParams(filters, 0, 60).get("tagsMode")).toBe("any");
  });

  it("leaves it out of a tab press, so switching the tab clears the selection", () => {
    expect(tabHref("all", "грузчик")).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
  });

  it("keeps the filter when the word changes", () => {
    const filters: ListFilters = { tab: "all", query: null, filter: { ids: [3], mode: "all" } };
    expect(searchTarget(filters, "склад", "/")).toBe(
      "/?tab=all&q=%D1%81%D0%BA%D0%BB%D0%B0%D0%B4&tags=3",
    );
  });

  it("builds a chip press on the same list", () => {
    const filters: ListFilters = { tab: "all", query: null, filter: { ids: [3], mode: "all" } };
    expect(tagFilterHref(filters, { ids: [3, 7], mode: "all" })).toBe("/?tab=all&tags=3.7");
    expect(tagFilterHref(filters, EMPTY_TAG_FILTER)).toBe("/?tab=all");
    expect(tagFilterHref({ tab: "unmarked", query: null, filter: EMPTY_TAG_FILTER }, { ids: [1], mode: "any" })).toBe(
      "/?tags=1&tagsMode=any",
    );
  });

  it("carries the untagged mode without a tags parameter", () => {
    const untagged: ListFilters = { tab: "all", query: "грузчик", filter: UNTAGGED_TAG_FILTER };
    expect(searchHref(untagged)).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&tagsMode=untagged",
    );
    expect(depthHref(untagged, 120)).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&tagsMode=untagged&shown=120",
    );
    expect(listApiParams(untagged, 0, 60).get("tagsMode")).toBe("untagged");
    expect(listApiParams(untagged, 0, 60).get("tags")).toBeNull();
    expect(tagFilterHref(untagged, { ids: [3], mode: "all" })).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&tags=3",
    );
    expect(tabHref("all", "грузчик")).toBe("/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA");
  });
});
