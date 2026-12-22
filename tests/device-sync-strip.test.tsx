import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DeviceSyncStrip } from "../app/_components/device-sync-strip";
import type { DeviceSyncUiBridge } from "../app/_ui/device-sync";
import type { DeviceSyncState } from "../lib/device-sync-types";

const NOW = new Date("2026-12-21T12:00:00.000Z");

function state(overrides: Partial<DeviceSyncState> = {}): DeviceSyncState {
  return {
    open: false,
    code: null,
    expiresAt: null,
    url: null,
    phase: "idle",
    message: null,
    devices: [],
    result: null,
    lastSyncAt: null,
    pendingReplace: null,
    progress: null,
    startedAt: null,
    codeExpired: false,
    codeBlocked: false,
    peerActivity: null,
    lastReport: null,
    unseenReport: false,
    ...overrides,
  };
}

const EMPTY = {
  stubs: 0,
  vacancies: 0,
  contacts: 0,
  images: 0,
  ocr: 0,
  state: 0,
  hidden: 0,
  tags: 0,
  links: 0,
  dropped: 0,
};

function bridge(): DeviceSyncUiBridge {
  return {
    state: async () => state(),
    open: async () => state(),
    close: async () => state(),
    forget: async () => state(),
    answerReplace: async () => state(),
    newCode: async () => state(),
    acknowledge: async () => state(),
    leave: async () => state(),
  };
}

function render(initialState: DeviceSyncState | null) {
  return renderToStaticMarkup(
    <DeviceSyncStrip
      bridge={bridge()}
      initialState={initialState}
      clock={NOW}
      onOpen={() => {}}
    />,
  );
}

describe("DeviceSyncStrip", () => {
  it("renders nothing without a bridge", () => {
    expect(
      renderToStaticMarkup(<DeviceSyncStrip bridge={null} initialState={state()} clock={NOW} onOpen={() => {}} />),
    ).toBe("");
  });

  it("renders nothing when no sync is running and no unseen report waits", () => {
    expect(render(state())).toBe("");
    expect(
      render(
        state({
          lastReport: {
            completedAt: NOW.toISOString(),
            durationMs: 3000,
            toPhone: null,
            toDesktop: EMPTY,
            warning: null,
            error: null,
            lost: false,
          },
        }),
      ),
    ).toBe("");
  });

  it("shows the running sync with its stage line and percent", () => {
    const html = render(
      state({
        open: true,
        phase: "syncing",
        progress: { stage: "upload", done: 300, total: 895 },
        startedAt: "2026-12-21T11:59:46.000Z",
      }),
    );
    expect(html).toContain("device-sync-strip");
    expect(html).toContain("Принимаю картинки: 300 из 895");
    expect(html).toContain("37%");
    expect(html).toContain("идёт 0:14");
    expect(html).not.toContain("Готово");
  });

  it("shows the finished report left unseen until the sync screen is opened", () => {
    const html = render(
      state({
        open: false,
        lastReport: {
          completedAt: NOW.toISOString(),
          durationMs: 72000,
          toPhone: { ...EMPTY, images: 5 },
          toDesktop: EMPTY,
          warning: null,
          error: null,
          lost: false,
        },
        unseenReport: true,
      }),
    );
    expect(html).toContain("Готово за 1 мин 12 с");
    expect(html).toContain("Компьютер → телефон: картинки 5");
  });
});
