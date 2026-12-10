import { describe, expect, it } from "vitest";

import { tabHref, TAB_ORDER } from "../lib/list-page";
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

describe("addresses the feed builds", () => {
  it("asks the list route with the tab, the word and the window", () => {
    const params = listApiParams("all", "грузчик", 60, 60);
    expect(params.get("tab")).toBe("all");
    expect(params.get("q")).toBe("грузчик");
    expect(params.get("offset")).toBe("60");
    expect(params.get("limit")).toBe("60");
  });

  it("leaves the word out of the request when nothing is searched", () => {
    expect(listApiParams("all", null, 0, 60).has("q")).toBe(false);
  });

  it("writes the depth together with the search word", () => {
    expect(depthHref("all", "грузчик", 120)).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&shown=120",
    );
    expect(depthHref("unmarked", null, 60)).toBe("/?shown=60");
  });

  it("asks for a new address only when it differs from the live one", () => {
    expect(searchTarget("all", "грузчик", "/?tab=all")).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
    expect(
      searchTarget("all", "грузчик", "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA"),
    ).toBeNull();
    expect(searchTarget("all", "грузчик", "/?tab=all&q=%D1%81%D0%B2%D0%B0%D1%80%D1%89%D0%B8%D0%BA")).toBe(
      "/?tab=all&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA",
    );
  });
});
