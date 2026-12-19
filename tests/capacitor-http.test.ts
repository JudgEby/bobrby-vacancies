import { describe, expect, it } from "vitest";

import { createCapacitorHttp, type NativeHttpPlugin } from "../adapters/capacitor/http";

describe("capacitor HTTP adapter", () => {
  it("returns the page text and sends the desktop user agent with both timeouts", async () => {
    const calls: Parameters<NativeHttpPlugin["get"]>[0][] = [];
    const plugin: NativeHttpPlugin = {
      async get(options) {
        calls.push(options);
        return { status: 200, data: "<html>ok</html>" };
      },
    };
    const http = createCapacitorHttp(plugin);

    const text = await http.getText("https://bobr.by/job/vacancy/", { timeoutMs: 30000 });

    expect(text).toBe("<html>ok</html>");
    expect(calls[0]).toEqual({
      url: "https://bobr.by/job/vacancy/",
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      connectTimeout: 30000,
      readTimeout: 30000,
    });
  });

  it("turns a non-2xx status into an HTTP error naming the status and url", async () => {
    const http = createCapacitorHttp({
      async get() {
        return { status: 503, data: "busy" };
      },
    });
    await expect(
      http.getText("https://bobr.by/job/vacancy/?page=2", { timeoutMs: 1000 }),
    ).rejects.toThrow("HTTP 503 for https://bobr.by/job/vacancy/?page=2");
  });

  it("refuses an answer that is not text", async () => {
    const http = createCapacitorHttp({
      async get() {
        return { status: 200, data: { html: "ok" } };
      },
    });
    await expect(http.getText("https://bobr.by/", { timeoutMs: 1000 })).rejects.toThrow(
      "non-text answer for https://bobr.by/",
    );
  });
});
