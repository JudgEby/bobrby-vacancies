import { describe, expect, it } from "vitest";

import { describeLastRun, describeRunDetails, formatSyncDuration, syncOutcomeLabel } from "../lib/sync-summary";
import type { SyncRun } from "../lib/sync-runs";

const NOW = new Date("2026-12-10T12:00:00.000Z");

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

describe("syncOutcomeLabel", () => {
  it("names every status the owner can see", () => {
    expect(syncOutcomeLabel("ok")).toBe("успешно");
    expect(syncOutcomeLabel("partial")).toBe("частично");
    expect(syncOutcomeLabel("failed")).toBe("не удался");
    expect(syncOutcomeLabel("running")).toBe("идёт");
  });
});

describe("formatSyncDuration", () => {
  it("counts seconds, minutes and hours in Russian", () => {
    expect(formatSyncDuration("2026-12-10T09:10:48.000Z", "2026-12-10T09:11:30.000Z")).toBe("42 с");
    expect(formatSyncDuration("2026-12-10T09:10:48.000Z", "2026-12-10T09:13:00.000Z")).toBe("2 мин 12 с");
    expect(formatSyncDuration("2026-12-10T09:10:48.000Z", "2026-12-10T09:12:48.000Z")).toBe("2 мин");
    expect(formatSyncDuration("2026-12-10T09:10:48.000Z", "2026-12-10T10:20:00.000Z")).toBe("1 ч 9 мин");
  });

  it("says nothing about a run that has not finished", () => {
    expect(formatSyncDuration("2026-12-10T09:10:48.000Z", null)).toBeNull();
  });

  it("never shows a negative time when the clock jumped", () => {
    expect(formatSyncDuration("2026-12-10T09:10:48.000Z", "2026-12-10T09:00:00.000Z")).toBe("0 с");
  });
});

describe("describeLastRun", () => {
  it("summarises a good run with its time, outcome, count and pages", () => {
    expect(describeLastRun(run(), NOW)).toBe(
      "Последний сбор: сегодня, 12:15 — успешно · найдено 938 · страниц 19 из 19",
    );
  });

  it("marks a partial run as partial", () => {
    expect(
      describeLastRun(run({ status: "partial", pagesDone: 18, error: "page 7 failed" }), NOW),
    ).toBe("Последний сбор: сегодня, 12:15 — частично · найдено 938 · страниц 18 из 19");
  });

  it("says only that a failed run failed", () => {
    expect(describeLastRun(run({ status: "failed", error: "page 1: 502" }), NOW)).toBe(
      "Последний сбор: сегодня, 12:15 — не удался",
    );
  });

  it("names an interrupted run as interrupted", () => {
    expect(
      describeLastRun(
        run({
          status: "failed",
          error: "interrupted: the app was closed while the crawl was running",
        }),
        NOW,
      ),
    ).toBe("Последний сбор: сегодня, 12:15 — прерван");
  });

  it("reports a crawl that is still running", () => {
    const running = run({ status: "running", finishedAt: null, pagesDone: 7 });
    expect(describeLastRun(running, NOW)).toBe("Сбор идёт · 7 из 19 страниц");
  });

  it("returns null when no run ever happened", () => {
    expect(describeLastRun(null, NOW)).toBeNull();
  });
});

describe("describeRunDetails", () => {
  it("lists pages, counters, contacts and duration of a finished run", () => {
    expect(describeRunDetails(run())).toEqual([
      "страниц: 19 из 19",
      "найдено вакансий: 938",
      "новых: 3, обновлено: 935, в архив: 0",
      "контакты: 40 из 40",
      "заняло 4 мин 12 с",
    ]);
  });

  it("hides the counters of a run that stored nothing", () => {
    const details = describeRunDetails(run({ status: "failed", inserted: 0, updated: 0, finishedAt: null }));
    expect(details).not.toContain("новых: 0, обновлено: 0, в архив: 0");
    expect(details).not.toContain("заняло 4 мин 12 с");
    expect(details[0]).toBe("страниц: 19 из 19");
  });

  it("hides the contact line when no contact image was read", () => {
    const details = describeRunDetails(run({ ocrDone: 0, ocrTotal: 0 }));
    expect(details.some((line) => line.startsWith("контакты"))).toBe(false);
  });
});
