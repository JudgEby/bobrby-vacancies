import { describe, expect, it } from "vitest";

import { isSameOrigin } from "../electron/url";

describe("isSameOrigin", () => {
  it("accepts a path on the app's own address", () => {
    expect(isSameOrigin("http://127.0.0.1:3456/vacancy/17", "http://127.0.0.1:3456")).toBe(
      true,
    );
  });

  it("rejects a host that merely starts with the app address", () => {
    expect(isSameOrigin("http://127.0.0.1:3456.evil.example/", "http://127.0.0.1:3456")).toBe(
      false,
    );
  });

  it("rejects another port and another protocol", () => {
    expect(isSameOrigin("http://127.0.0.1:3457/", "http://127.0.0.1:3456")).toBe(false);
    expect(isSameOrigin("https://127.0.0.1:3456/", "http://127.0.0.1:3456")).toBe(false);
  });

  it("treats an unparsable address as foreign", () => {
    expect(isSameOrigin("not a url", "http://127.0.0.1:3456")).toBe(false);
  });
});
