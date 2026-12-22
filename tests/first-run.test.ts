import { describe, expect, it } from "vitest";

import { needsFirstRunChoice, panelAutoStart } from "../lib/first-run";

const empty = { last: null, current: null };

describe("needsFirstRunChoice", () => {
  it("asks on an app with device sync and a never-collected empty base", () => {
    expect(needsFirstRunChoice({ deviceSyncRole: "host", total: 0, sync: empty })).toBe(true);
    expect(needsFirstRunChoice({ deviceSyncRole: "guest", total: 0, sync: empty })).toBe(true);
  });

  it("never asks in a plain browser", () => {
    expect(needsFirstRunChoice({ total: 0, sync: empty })).toBe(false);
  });

  it("does not ask once the base has vacancies or a running crawl", () => {
    expect(needsFirstRunChoice({ deviceSyncRole: "host", total: 1, sync: empty })).toBe(false);
    const running = {
      id: 1,
      pid: null,
      startedAt: "",
      heartbeatAt: "",
      finishedAt: null,
      status: "running" as const,
      pagesTotal: null,
      pagesDone: 0,
      found: 0,
      inserted: 0,
      updated: 0,
      archived: 0,
      ocrDone: 0,
      ocrTotal: 0,
      error: null,
    };
    expect(
      needsFirstRunChoice({ deviceSyncRole: "host", total: 0, sync: { last: null, current: running } }),
    ).toBe(false);
  });

  it("does not ask after any earlier run", () => {
    const failed = {
      id: 1,
      pid: null,
      startedAt: "",
      heartbeatAt: "",
      finishedAt: null,
      status: "failed" as const,
      pagesTotal: null,
      pagesDone: 0,
      found: 0,
      inserted: 0,
      updated: 0,
      archived: 0,
      ocrDone: 0,
      ocrTotal: 0,
      error: "page 1: 502",
    };
    expect(
      needsFirstRunChoice({ deviceSyncRole: "guest", total: 0, sync: { last: failed, current: null } }),
    ).toBe(false);
  });
});

describe("panelAutoStart", () => {
  it("holds the crawl while the question waits and after a chosen sync", () => {
    expect(panelAutoStart("question")).toEqual({ autoStartBlocked: true, startNow: false });
    expect(panelAutoStart("sync")).toEqual({ autoStartBlocked: true, startNow: false });
  });

  it("starts at once after «Обновить сейчас» and holds nothing otherwise", () => {
    expect(panelAutoStart("update")).toEqual({ autoStartBlocked: false, startNow: true });
    expect(panelAutoStart(null)).toEqual({ autoStartBlocked: false, startNow: false });
  });
});
