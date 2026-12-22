import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CrawlStrip } from "../app/_components/crawl-strip";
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

function render(value: SyncRun | null, onOpen: () => void = () => {}): string {
  return renderToStaticMarkup(<CrawlStrip run={value} onOpen={onOpen} />);
}

describe("CrawlStrip", () => {
  it("draws nothing while no crawl runs", () => {
    expect(render(null)).toBe("");
  });

  it("shows the pages read, the share and a bar", () => {
    const html = render(run({ status: "running", finishedAt: null, pagesDone: 7 }));

    expect(html).toContain("Обновляю: 7 из 19 страниц · 37%");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="37"');
    expect(html).toContain("width:37%");
  });

  it("keeps the bar moving while the first page is not read yet", () => {
    const html = render(run({ pagesTotal: null, pagesDone: 0 }));

    expect(html).toContain("Обновляю: читаю первую страницу");
    expect(html).toContain("is-indeterminate");
    expect(html).not.toContain("aria-valuenow");
  });

  it("names the contact pass and its share", () => {
    const html = render(run({ status: "running", finishedAt: null, ocrDone: 12, ocrTotal: 40 }));

    expect(html).toContain("Распознаю контакты: 12 из 40 · 30%");
  });

  it("is a plain button that opens the menu", () => {
    const html = render(run({ status: "running", finishedAt: null, pagesDone: 7 }));

    expect(html).toMatch(/<button[^>]*type="button"[^>]*class="crawl-strip"[^>]*>/);
  });
});
