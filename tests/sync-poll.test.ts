import { describe, expect, it } from "vitest";

import { interpretStatus, START_TIMEOUT_MS, type PollBefore } from "../lib/sync-poll";
import type { SyncRun } from "../lib/sync-runs";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");

function run(status: SyncRun["status"], overrides: Partial<SyncRun> = {}): SyncRun {
  return {
    id: 8,
    pid: 4242,
    startedAt: "2026-12-10T11:58:00.000Z",
    heartbeatAt: "2026-12-10T11:59:00.000Z",
    finishedAt: status === "running" ? null : "2026-12-10T11:59:00.000Z",
    status,
    pagesTotal: 19,
    pagesDone: 7,
    found: 300,
    inserted: 0,
    updated: 0,
    archived: 0,
    ocrDone: 0,
    ocrTotal: 0,
    error: null,
    ...overrides,
  };
}

const idle: PollBefore = { starting: false, startedAtMs: null, hadRun: false };
const justPressed: PollBefore = { starting: true, startedAtMs: NOW - 1000, hadRun: false };
const watching: PollBefore = { starting: false, startedAtMs: null, hadRun: true };

describe("interpretStatus", () => {
  it("keeps waiting for the run row the child has not written yet", () => {
    const answer = interpretStatus(justPressed, { current: null, last: null }, NOW);
    expect(answer.poll).toBe(true);
    expect(answer.starting).toBe(true);
    expect(answer.error).toBeNull();
    expect(answer.refresh).toBe(false);
  });

  it("gives up on a child that never reported itself", () => {
    const late = { ...justPressed, startedAtMs: NOW - START_TIMEOUT_MS - 1 };
    const answer = interpretStatus(late, { current: null, last: null }, NOW);
    expect(answer.poll).toBe(false);
    expect(answer.starting).toBe(false);
    expect(answer.error).toContain("Сбор не запустился");
  });

  it("stays quiet when nothing was pressed and nothing runs", () => {
    const answer = interpretStatus(idle, { current: null, last: null }, NOW);
    expect(answer.poll).toBe(false);
    expect(answer.error).toBeNull();
    expect(answer.refresh).toBe(false);
  });

  it("draws a running crawl and stops waiting for the row", () => {
    const answer = interpretStatus(justPressed, { current: run("running"), last: run("running") }, NOW);
    expect(answer.poll).toBe(true);
    expect(answer.starting).toBe(false);
    expect(answer.startedAtMs).toBeNull();
    expect(answer.current?.pagesDone).toBe(7);
  });

  it("never reports a timeout while a run is visible", () => {
    const late = { starting: true, startedAtMs: NOW - START_TIMEOUT_MS - 1, hadRun: true };
    const answer = interpretStatus(late, { current: run("running"), last: run("running") }, NOW);
    expect(answer.error).toBeNull();
    expect(answer.poll).toBe(true);
  });

  it("reloads the list once the watched run is gone", () => {
    const answer = interpretStatus(watching, { current: null, last: run("ok") }, NOW);
    expect(answer.poll).toBe(false);
    expect(answer.refresh).toBe(true);
    expect(answer.current).toBeNull();
    expect(answer.last?.status).toBe("ok");
  });

  it("keeps the last run it saw when the crawl finishes", () => {
    const answer = interpretStatus(watching, { current: null, last: run("failed", { error: "page 1: 502" }) }, NOW);
    expect(answer.last?.error).toBe("page 1: 502");
  });
});
