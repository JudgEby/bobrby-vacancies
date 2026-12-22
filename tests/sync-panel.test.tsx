import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { SyncPanel } from "../app/_components/sync-panel";
import { SyncWatchProvider, type SyncWatch } from "../app/_ui/sync-watch";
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

function render(props: Partial<Parameters<typeof SyncPanel>[0]> = {}): string {
  return renderToStaticMarkup(
    <SyncPanel
      autoSyncEnabled
      autoSyncDue={false}
      currentRun={null}
      lastRun={null}
      serverNow={NOW.toISOString()}
      {...props}
    />,
  );
}

function button(markup: string): string {
  return markup.match(/<button[^>]*class="sync-button"[^>]*>/)?.[0] ?? "";
}

describe("SyncPanel", () => {
  it("shows how many pages are read and keeps the button out of reach", () => {
    const markup = render({ currentRun: run({ status: "running", finishedAt: null, pagesDone: 7 }) });
    expect(markup).toContain("Собираем: 7 из 19 страниц");
    expect(markup).toContain('class="sync-bar-fill"');
    expect(markup).toContain("width:37%");
    expect(button(markup)).toContain("disabled");
  });

  it("switches to the contact pass once every page is read", () => {
    const markup = render({
      currentRun: run({ status: "running", finishedAt: null, ocrDone: 12, ocrTotal: 40 }),
    });
    expect(markup).toContain("Распознаём контакты: 12 из 40");
    expect(markup).not.toContain("Собираем: 19 из 19");
  });

  it("keeps an empty bar moving while the first page is not read yet", () => {
    const markup = render({
      currentRun: run({ status: "running", finishedAt: null, pagesTotal: null, pagesDone: 0 }),
    });
    expect(markup).toContain("Читаю первую страницу");
    expect(markup).toContain("is-indeterminate");
  });

  it("reports a failed last run with its reason and a retry button", () => {
    const markup = render({
      lastRun: run({ status: "failed", error: "page 1: 502", inserted: 0, updated: 0 }),
    });
    expect(markup).toContain("не удался");
    expect(markup).toContain("page 1: 502");
    expect(markup).toContain("Повторить");
    expect(button(markup)).not.toContain("disabled");
  });

  it("reports a good last run with its counters", () => {
    const markup = render({ lastRun: run() });
    expect(markup).toContain("успешно · найдено 938 · страниц 19 из 19");
    expect(markup).toContain("новых: 3, обновлено: 935, в архив: 0");
    expect(markup).toContain("контакты: 40 из 40");
    expect(markup).not.toContain("Повторить");
  });

  it("says so while nothing was ever collected", () => {
    const markup = render();
    expect(markup).toContain("Ещё не собирали");
    expect(button(markup)).not.toContain("disabled");
  });

  it("draws the automatic refresh switch in its stored position", () => {
    expect(render({ autoSyncEnabled: true })).toContain("Обновлять автоматически");
    expect(render({ autoSyncEnabled: false })).toMatch(/<input[^>]*type="checkbox"[^>]*>/);
    expect(render({ autoSyncEnabled: false })).not.toMatch(/<input[^>]*checked/);
  });

  it("draws the run of a shared watch instead of its own prop", () => {
    const watch: SyncWatch = {
      current: run({ status: "running", finishedAt: null, pagesDone: 7 }),
      last: null,
      starting: false,
      error: null,
      start: () => {},
    };
    const markup = renderToStaticMarkup(
      <SyncWatchProvider value={watch}>
        <SyncPanel
          autoSyncEnabled
          autoSyncDue={false}
          currentRun={null}
          lastRun={null}
          serverNow={NOW.toISOString()}
        />
      </SyncWatchProvider>,
    );

    expect(markup).toContain("Собираем: 7 из 19 страниц");
    expect(markup).toContain("width:37%");
    expect(button(markup)).toContain("disabled");
  });

  it("shows the error of a shared watch", () => {
    const watch: SyncWatch = {
      current: null,
      last: null,
      starting: false,
      error: "Сбор уже идёт — дождитесь, пока он закончится.",
      start: () => {},
    };
    const markup = renderToStaticMarkup(
      <SyncWatchProvider value={watch}>
        <SyncPanel
          autoSyncEnabled
          autoSyncDue={false}
          currentRun={null}
          lastRun={null}
          serverNow={NOW.toISOString()}
        />
      </SyncWatchProvider>,
    );

    expect(markup).toContain("Сбор уже идёт — дождитесь, пока он закончится.");
  });
});
