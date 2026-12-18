import { describe, expect, it } from "vitest";

import { scrollAddress, shouldResetScroll } from "../web/src/scroll";
import { loadedView, type Loaded } from "../web/src/use-loaded";
import { hashHref, hashSearch, parseListParams } from "../web/src/runtime";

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

describe("hashSearch", () => {
  it("reads the query after the hash path, including a stale router address", () => {
    expect(hashSearch("#/?tab=all&shown=120&q=x")).toBe("tab=all&shown=120&q=x");
    expect(hashSearch("#/vacancy/1?from=all")).toBe("from=all");
    expect(hashSearch("#/")).toBe("");
    expect(hashSearch("")).toBe("");
  });
});

describe("loadedView", () => {
  const base: Loaded<string> = { data: "rows", failed: false, loading: false, reload: () => {} };

  it("shows the error and its retry even when earlier data is still remembered", () => {
    const view = loadedView({ ...base, failed: true });
    expect(view.kind).toBe("error");
    if (view.kind === "error") expect(view.retry).toBe(base.reload);
  });

  it("keeps the old data during a reload and shows loading only before the first answer", () => {
    expect(loadedView({ ...base, loading: true })).toEqual({ kind: "ready", data: "rows" });
    expect(loadedView({ ...base, data: undefined, loading: true })).toEqual({ kind: "loading" });
    expect(loadedView({ ...base, data: undefined, failed: true }).kind).toBe("error");
  });
});

describe("scrollAddress", () => {
  it("keys scroll places by the screen, ignoring the feed's shown depth", () => {
    expect(scrollAddress("/", "?tab=all&shown=120")).toBe("/?tab=all");
    expect(scrollAddress("/", "")).toBe("/");
    expect(scrollAddress("/vacancy/1", "?from=all&q=x")).toBe("/vacancy/1?from=all&q=x");
    expect(scrollAddress("/about", "?shown=60")).toBe("/about");
  });
});

describe("shouldResetScroll", () => {
  it("scrolls to the top on a forward navigation and not on back/forward or the first mount", () => {
    expect(shouldResetScroll(null, "a", "POP")).toBe(false);
    expect(shouldResetScroll("a", "b", "PUSH")).toBe(true);
    expect(shouldResetScroll("a", "b", "REPLACE")).toBe(true);
    expect(shouldResetScroll("a", "b", "POP")).toBe(false);
    expect(shouldResetScroll("a", "a", "PUSH")).toBe(false);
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
