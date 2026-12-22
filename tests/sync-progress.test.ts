import { describe, expect, it } from "vitest";

import { crawlPercentText, crawlProgress, crawlStripLine } from "../lib/sync-progress";
import type { SyncRun } from "../lib/sync-runs";

function run(overrides: Partial<SyncRun> = {}): SyncRun {
  return {
    id: 1,
    pid: 4242,
    startedAt: "2026-12-10T09:10:48.000Z",
    heartbeatAt: "2026-12-10T09:15:00.000Z",
    finishedAt: "2026-12-10T09:15:00.000Z",
    status: "ok",
    pagesTotal: 19,
    pagesDone: 19,
    found: 938,
    inserted: 3,
    updated: 935,
    archived: 0,
    ocrDone: 40,
    ocrTotal: 40,
    error: null,
    ...overrides,
  };
}

describe("crawlProgress", () => {
  it("counts pages while the list is being read", () => {
    expect(crawlProgress(run({ status: "running", finishedAt: null, pagesDone: 7 }))).toEqual({
      label: "Собираем: 7 из 19 страниц",
      percent: 37,
    });
  });

  it("switches to the contact pass once every page is read", () => {
    expect(crawlProgress(run({ ocrDone: 12, ocrTotal: 40 }))).toEqual({
      label: "Распознаём контакты: 12 из 40",
      percent: 30,
    });
  });

  it("admits it does not know the count on the first page", () => {
    expect(crawlProgress(run({ pagesTotal: null, pagesDone: 0 }))).toEqual({
      label: "Читаю первую страницу",
      percent: null,
    });
  });
});

describe("crawlStripLine", () => {
  it("names the pages read and the share", () => {
    expect(crawlStripLine(run({ status: "running", finishedAt: null, pagesDone: 7 }))).toBe(
      "Обновляю: 7 из 19 страниц · 37%",
    );
  });

  it("names the contact pass and its share", () => {
    expect(crawlStripLine(run({ ocrDone: 12, ocrTotal: 40 }))).toBe(
      "Распознаю контакты: 12 из 40 · 30%",
    );
  });

  it("says it is still reading the first page", () => {
    expect(crawlStripLine(run({ pagesTotal: null, pagesDone: 0 }))).toBe(
      "Обновляю: читаю первую страницу",
    );
  });
});

describe("crawlPercentText", () => {
  it("formats a known percent and leaves an unknown one empty", () => {
    expect(crawlPercentText(37)).toBe("37%");
    expect(crawlPercentText(null)).toBeNull();
  });
});
