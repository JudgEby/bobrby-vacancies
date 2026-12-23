import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Sidebar } from "../app/_components/sidebar";
import type { SyncStatus } from "../core/use-cases/sync-status";
import { withRuntime } from "./helpers/runtime";

const NOW = new Date("2026-12-10T12:00:00.000Z");

const EMPTY_SYNC: SyncStatus = {
  autoSyncEnabled: true,
  autoSyncDue: true,
  current: null,
  last: null,
  lastCompleted: null,
};

type Props = Parameters<typeof Sidebar>[0];

function render(
  overrides: Partial<Props> = {},
  runtime: { deviceSyncRole?: "host" | "guest" } = { deviceSyncRole: "host" },
): string {
  return renderToStaticMarkup(
    withRuntime(
      <Sidebar
        total={0}
        sync={EMPTY_SYNC}
        textScalePercent={100}
        theme="light"
        serverNow={NOW.toISOString()}
        tags={[]}
        {...overrides}
      />,
      runtime,
    ) as never,
  );
}

describe("Sidebar first-run question", () => {
  it("asks an empty desktop or Android app how to start", () => {
    for (const role of ["host", "guest"] as const) {
      const html = render({}, { deviceSyncRole: role });
      expect(html).toContain("Обновить вакансии или синхронизировать?");
      expect(html).toContain(">Обновить сейчас</button>");
      expect(html).toContain(">Синхронизировать</button>");
    }
  });

  it("never asks in a plain browser", () => {
    const html = render({}, {});
    expect(html).not.toContain("Обновить вакансии или синхронизировать?");
  });

  it("does not ask when the base has vacancies or a run exists", () => {
    expect(render({ total: 1 })).not.toContain("Обновить вакансии или синхронизировать?");
    const failed = {
      id: 1,
      pid: null,
      startedAt: NOW.toISOString(),
      heartbeatAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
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
    expect(render({ sync: { ...EMPTY_SYNC, last: failed } })).not.toContain(
      "Обновить вакансии или синхронизировать?",
    );
    const running = { ...failed, status: "running" as const, finishedAt: null, error: null };
    expect(render({ sync: { ...EMPTY_SYNC, current: running } })).not.toContain(
      "Обновить вакансии или синхронизировать?",
    );
  });
});
