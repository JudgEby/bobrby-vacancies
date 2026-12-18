import { describe, expect, it } from "vitest";

import { hashHref, parseListParams } from "../web/src/runtime";

describe("hashHref", () => {
  it("prefixes internal paths with a hash", () => {
    expect(hashHref("/")).toBe("#/");
    expect(hashHref("/?tab=all")).toBe("#/?tab=all");
    expect(hashHref("/vacancy/12?from=all&q=x")).toBe("#/vacancy/12?from=all&q=x");
    expect(hashHref("/about")).toBe("#/about");
  });

  it("leaves external, protocol-relative, mailto, tel and anchor links alone", () => {
    for (const href of [
      "https://bobr.by/job/vacancy/1",
      "//cdn.example/x",
      "mailto:a@b.ru",
      "tel:+375291234567",
      "#card-1",
    ]) {
      expect(hashHref(href)).toBe(href);
    }
  });
});

describe("parseListParams", () => {
  it("reads every list parameter, missing ones as null", () => {
    expect(
      parseListParams(new URLSearchParams("tab=all&shown=120&q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&tags=1.2&tagsMode=any")),
    ).toEqual({ tab: "all", shown: "120", q: "грузчик", tags: "1.2", tagsMode: "any" });
    expect(parseListParams(new URLSearchParams())).toEqual({
      tab: null,
      shown: null,
      q: null,
      tags: null,
      tagsMode: null,
    });
  });
});
