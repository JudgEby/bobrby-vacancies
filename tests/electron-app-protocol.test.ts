import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  APP_HOST,
  APP_INDEX_URL,
  APP_SCHEME,
  isAppUrl,
  resolveAppAsset,
} from "../electron/app-protocol";

const WEB_ROOT = resolve("/app/resources/web");

describe("resolveAppAsset", () => {
  it("maps the index, relative assets and hash URLs into the web folder", () => {
    expect(APP_SCHEME).toBe("app");
    expect(APP_HOST).toBe("bobrby");
    expect(APP_INDEX_URL).toBe("app://bobrby/index.html");
    expect(resolveAppAsset(APP_INDEX_URL, WEB_ROOT)).toBe(join(WEB_ROOT, "index.html"));
    expect(resolveAppAsset("app://bobrby/", WEB_ROOT)).toBe(join(WEB_ROOT, "index.html"));
    expect(resolveAppAsset("app://bobrby/assets/index-abc.js", WEB_ROOT)).toBe(
      join(WEB_ROOT, "assets", "index-abc.js"),
    );
    expect(resolveAppAsset("app://bobrby/index.html#/vacancy/17", WEB_ROOT)).toBe(
      join(WEB_ROOT, "index.html"),
    );
    expect(resolveAppAsset("app://bobrby/tessdata/eng.traineddata?v=1", WEB_ROOT)).toBe(
      join(WEB_ROOT, "tessdata", "eng.traineddata"),
    );
  });

  it("refuses traversal, malformed paths and every foreign origin", () => {
    for (const url of [
      "app://bobrby/../secret",
      "app://bobrby/assets/../../secret",
      "app://bobrby/%2e%2e/secret",
      "app://bobrby/..%5csecret",
      "app://bobrby/assets%5c..%5c..%5csecret",
      "app://bobrby/%00",
      "app://bobrby/assets/%E0%A4%A",
      "app://evil/index.html",
      "app://bobrby:8080/index.html",
      "http://bobrby/index.html",
      "file:///C:/index.html",
      "not a url",
    ]) {
      expect(resolveAppAsset(url, WEB_ROOT)).toBeNull();
    }
  });
});

describe("isAppUrl", () => {
  it("accepts only the app scheme and host", () => {
    expect(isAppUrl("app://bobrby/index.html")).toBe(true);
    expect(isAppUrl("app://bobrby/index.html#/vacancy/1?from=all")).toBe(true);
    expect(isAppUrl("http://bobrby/index.html")).toBe(false);
    expect(isAppUrl("app://evil/index.html")).toBe(false);
    expect(isAppUrl("app://bobrby:8080/index.html")).toBe(false);
    expect(isAppUrl("not a url")).toBe(false);
  });
});
