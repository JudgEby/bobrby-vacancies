import { describe, expect, it } from "vitest";

import { AppDataError } from "../app/_data/app-data";
import { createDesktopAppDataClient } from "../app/_data/desktop-client";
import { TagRequestError } from "../lib/tag-client";
import type { BobrbyAppBridge, DesktopMethod, DesktopReply } from "../lib/desktop-bridge";

interface Call {
  method: DesktopMethod;
  payload: unknown;
}

function fakeBridge(
  reply: (method: DesktopMethod, payload: unknown) => DesktopReply | Promise<DesktopReply>,
): { bridge: BobrbyAppBridge; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    bridge: {
      async invoke(method, payload) {
        calls.push({ method, payload });
        return reply(method, payload);
      },
    },
  };
}

describe("createDesktopAppDataClient", () => {
  it("reads the sidebar and turns the ISO clock into a Date", async () => {
    const model = { total: 3, sync: {}, textScalePercent: 100, tags: [] };
    const { bridge, calls } = fakeBridge(() => ({
      ok: true,
      value: { model, now: "2026-12-19T12:00:00.000Z" },
    }));
    const client = createDesktopAppDataClient(bridge);

    const answer = await client.sidebar();

    expect(calls).toEqual([{ method: "sidebar", payload: undefined }]);
    expect(answer.model).toBe(model);
    expect(answer.now).toBeInstanceOf(Date);
    expect(answer.now.toISOString()).toBe("2026-12-19T12:00:00.000Z");
  });

  it("rejects an invalid timestamp and maps bridge errors to AppDataError", async () => {
    const badTime = fakeBridge(() => ({
      ok: true,
      value: { model: {}, now: "not a date" },
    }));
    await expect(createDesktopAppDataClient(badTime.bridge).sidebar()).rejects.toMatchObject({
      name: "AppDataError",
      status: 0,
      message: "invalid timestamp",
    });

    const failed = fakeBridge(() => ({ ok: false, status: 409, error: "sync already running" }));
    await expect(createDesktopAppDataClient(failed.bridge).startSync()).rejects.toEqual(
      new AppDataError(409, "sync already running"),
    );
  });

  it("sends list parameters and reads a dated list page", async () => {
    const model = { tab: "all", items: [], total: 0 };
    const { bridge, calls } = fakeBridge(() => ({
      ok: true,
      value: { model, now: "2026-12-19T12:00:00.000Z" },
    }));
    const client = createDesktopAppDataClient(bridge);

    const answer = await client.listPage({ tab: "all", shown: "60", q: "грузчик" });

    expect(calls).toEqual([
      {
        method: "listPage",
        payload: { tab: "all", shown: "60", q: "грузчик", tags: null, tagsMode: null },
      },
    ]);
    expect(answer.model).toBe(model);
    expect(answer.now.toISOString()).toBe("2026-12-19T12:00:00.000Z");
  });

  it("returns null for a missing detail page and rethrows other errors", async () => {
    const missing = fakeBridge((method, payload) => {
      expect(method).toBe("detailPage");
      expect(payload).toEqual({ id: "77" });
      return { ok: false, status: 404, error: "vacancy not found" };
    });
    await expect(createDesktopAppDataClient(missing.bridge).detailPage("77")).resolves.toBeNull();

    const broken = fakeBridge(() => ({ ok: false, status: 500, error: "boom" }));
    await expect(createDesktopAppDataClient(broken.bridge).detailPage("77")).rejects.toEqual(
      new AppDataError(500, "boom"),
    );
  });

  it("converts the endless-scroll query into a plain payload", async () => {
    const { bridge, calls } = fakeBridge(() => ({
      ok: true,
      value: { items: [], total: 0 },
    }));
    const client = createDesktopAppDataClient(bridge);

    await client.listWindow(
      new URLSearchParams("tab=all&q=водитель&tags=1.2&tagsMode=any&offset=60&limit=60"),
    );

    expect(calls).toEqual([
      {
        method: "listWindow",
        payload: {
          tab: "all",
          q: "водитель",
          tags: "1.2",
          tagsMode: "any",
          offset: "60",
          limit: "60",
        },
      },
    ]);
  });

  it("sends settings, state and undo payloads in the agreed shapes", async () => {
    const reply = (method: DesktopMethod, _payload: unknown): DesktopReply => {
      if (method === "syncStatus") return { ok: true, value: { current: null } };
      if (method === "startSync") return { ok: true, value: { pid: 4242 } };
      if (method === "setAutoSync") return { ok: true, value: { autoSync: false } };
      if (method === "setTextScale") return { ok: true, value: { textScale: 120 } };
      if (method === "setTheme") return { ok: true, value: { theme: "cocoa" } };
      return { ok: true, value: { ok: true } };
    };
    const { bridge, calls } = fakeBridge(reply);
    const client = createDesktopAppDataClient(bridge);

    await expect(client.syncStatus()).resolves.toEqual({ current: null });
    await expect(client.startSync()).resolves.toEqual({ pid: 4242 });
    await expect(client.setAutoSync(false)).resolves.toEqual({ autoSync: false });
    await expect(client.setTextScale(120)).resolves.toEqual({ textScale: 120 });
    await expect(client.setTheme("cocoa")).resolves.toEqual({ theme: "cocoa" });
    await client.applyState({ action: "status", id: 7, status: "favorite" });
    await client.undo(31);

    expect(calls).toEqual([
      { method: "syncStatus", payload: undefined },
      { method: "startSync", payload: undefined },
      { method: "setAutoSync", payload: false },
      { method: "setTextScale", payload: 120 },
      { method: "setTheme", payload: "cocoa" },
      { method: "applyState", payload: { action: "status", id: 7, status: "favorite" } },
      { method: "undo", payload: { id: 31 } },
    ]);
  });

  it("caches the tag list, clears it on writes and failures, and maps tag errors", async () => {
    const tags = [{ id: 1, name: "срочно", color: "green" }];
    let failList = false;
    const { bridge, calls } = fakeBridge((method) => {
      if (method === "tags.list") {
        if (failList) return { ok: false, status: 500, error: "boom" };
        return { ok: true, value: { tags } };
      }
      if (method === "tags.create") return { ok: false, status: 409, error: "уже есть" };
      if (method === "tags.update") return { ok: true, value: { tag: tags[0] } };
      return { ok: true, value: { ok: true } };
    });
    const client = createDesktopAppDataClient(bridge);

    await expect(client.tags.list()).resolves.toBe(tags);
    await expect(client.tags.list()).resolves.toBe(tags);
    expect(calls.filter((call) => call.method === "tags.list")).toHaveLength(1);

    await expect(client.tags.create("срочно", "green", 5)).rejects.toEqual(
      new TagRequestError(409, "уже есть"),
    );
    expect(calls.at(-1)).toEqual({
      method: "tags.create",
      payload: { name: "срочно", color: "green", vacancyId: 5 },
    });

    await expect(client.tags.update(1, "важно", "blue")).resolves.toEqual(tags[0]);
    expect(calls.at(-1)).toEqual({
      method: "tags.update",
      payload: { id: 1, name: "важно", color: "blue" },
    });
    await client.tags.remove(1);
    expect(calls.at(-1)).toEqual({ method: "tags.remove", payload: { id: 1 } });
    await client.tags.attach(7, 1);
    expect(calls.at(-1)).toEqual({ method: "tags.attach", payload: { vacancyId: 7, tagId: 1 } });
    await client.tags.detach(7, 1);
    expect(calls.at(-1)).toEqual({ method: "tags.detach", payload: { vacancyId: 7, tagId: 1 } });

    failList = true;
    await expect(client.tags.list()).rejects.toBeInstanceOf(TagRequestError);
    expect(calls.filter((call) => call.method === "tags.list")).toHaveLength(2);

    failList = false;
    await expect(client.tags.list()).resolves.toBe(tags);
    expect(calls.filter((call) => call.method === "tags.list")).toHaveLength(3);
  });
});
