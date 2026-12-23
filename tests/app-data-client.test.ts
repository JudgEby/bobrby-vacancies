import { describe, expect, it } from "vitest";

import { AppDataError } from "../app/_data/app-data";
import { createHttpAppDataClient } from "../app/_data/http-client";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeFetch(handler: (call: Call) => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const NOW = "2026-12-10T12:00:00.000Z";

describe("createHttpAppDataClient", () => {
  it("reads the screen models with their server clock", async () => {
    const { fetchImpl, calls } = fakeFetch(({ url }) => {
      if (url === "/api/screen/list?tab=all&q=%D0%93%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA") {
        return json({ model: { tab: "all" }, now: NOW });
      }
      if (url === "/api/screen/sidebar") return json({ model: { total: 2 }, now: NOW });
      if (url === "/api/screen/detail?id=12") return json({ model: { vacancy: { id: 12 } }, now: NOW });
      return json({ error: "unexpected" }, 500);
    });

    const client = createHttpAppDataClient(fetchImpl);
    const list = await client.listPage({ tab: "all", q: "Грузчик", shown: null });
    expect(list.model).toEqual({ tab: "all" });
    expect(list.now).toBeInstanceOf(Date);
    expect(list.now.toISOString()).toBe(NOW);
    expect(calls[0].init).toMatchObject({ cache: "no-store" });

    const sidebar = await client.sidebar();
    expect(sidebar.model).toEqual({ total: 2 });
    expect(sidebar.now.toISOString()).toBe(NOW);

    const detail = await client.detailPage("12");
    expect(detail?.model).toEqual({ vacancy: { id: 12 } });
  });

  it("turns a missing vacancy into null and other failures into AppDataError", async () => {
    const { fetchImpl } = fakeFetch(({ url }) => {
      if (url.includes("id=404")) return json({ error: "vacancy not found" }, 404);
      return json({ error: "boom" }, 503);
    });
    const client = createHttpAppDataClient(fetchImpl);
    expect(await client.detailPage("404")).toBeNull();
    await expect(client.detailPage("1")).rejects.toMatchObject({ name: "AppDataError", status: 503 });
  });

  it("reports a network failure as status 0", async () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const client = createHttpAppDataClient(fetchImpl);
    const error = await client.sidebar().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(AppDataError);
    expect((error as AppDataError).status).toBe(0);
  });

  it("parses the list window and sync status", async () => {
    const { fetchImpl, calls } = fakeFetch(({ url }) => {
      if (url.startsWith("/api/list?")) return json({ items: [{ id: 1 }], total: 7 });
      if (url === "/api/sync/status") return json({ autoSyncEnabled: true, autoSyncDue: false });
      return json({ error: "unexpected" }, 500);
    });
    const client = createHttpAppDataClient(fetchImpl);
    const params = new URLSearchParams({ tab: "all", offset: "60", limit: "60" });
    expect(await client.listWindow(params)).toEqual({ items: [{ id: 1 }], total: 7 });
    expect(calls[0].url).toBe("/api/list?tab=all&offset=60&limit=60");
    expect(await client.syncStatus()).toEqual({ autoSyncEnabled: true, autoSyncDue: false });
    expect(calls[1].url).toBe("/api/sync/status");
  });

  it("posts the commands with JSON bodies", async () => {
    const { fetchImpl, calls } = fakeFetch(({ url }) => {
      if (url === "/api/sync") return json({ ok: true, pid: 4242 });
      if (url === "/api/settings") return json({ ok: true, autoSync: false, textScale: 120, theme: "cocoa" });
      if (url === "/api/state" || url === "/api/undo") return json({ ok: true });
      return json({ error: "unexpected" }, 500);
    });
    const client = createHttpAppDataClient(fetchImpl);
    expect(await client.startSync()).toEqual({ pid: 4242 });
    expect(calls[0].init?.method).toBe("POST");
    expect(await client.setAutoSync(false)).toEqual({ autoSync: false });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ autoSync: false });
    expect(await client.setTextScale(120)).toEqual({ textScale: 120 });
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ textScale: 120 });
    expect(await client.setTheme("cocoa")).toEqual({ theme: "cocoa" });
    expect(JSON.parse(String(calls[3].init?.body))).toEqual({ theme: "cocoa" });
    const command = { action: "status" as const, id: 1, status: "favorite" as const };
    await client.applyState(command);
    expect(calls[4].url).toBe("/api/state");
    expect(JSON.parse(String(calls[4].init?.body))).toEqual(command);
    await client.undo(3);
    expect(calls[5].url).toBe("/api/undo");
    expect(JSON.parse(String(calls[5].init?.body))).toEqual({ id: 3 });
  });

  it("keeps the status of a refused command", async () => {
    const { fetchImpl } = fakeFetch(({ url }) => {
      if (url === "/api/sync") return json({ error: "sync already running" }, 409);
      if (url === "/api/state") return json({ error: "vacancy not found" }, 404);
      return json({ error: "boom" }, 500);
    });
    const client = createHttpAppDataClient(fetchImpl);
    await expect(client.startSync()).rejects.toMatchObject({ status: 409 });
    await expect(
      client.applyState({ action: "hide-employer", id: 9 }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("serves the tag dictionary through the tag client", async () => {
    const { fetchImpl } = fakeFetch(() => json({ tags: [{ id: 1, name: "Срочно", count: 2 }] }));
    const client = createHttpAppDataClient(fetchImpl);
    expect(await client.tags.list()).toEqual([{ id: 1, name: "Срочно", count: 2 }]);
  });
});
