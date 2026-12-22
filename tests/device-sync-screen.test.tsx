import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DeviceSyncScreen } from "../app/_components/device-sync-screen";
import type { DeviceSyncUiBridge } from "../app/_ui/device-sync";
import type { DeviceSyncState } from "../lib/device-sync-types";

const NOW = new Date("2026-12-21T12:00:00.000Z");

function fakeBridge(): DeviceSyncUiBridge {
  const state = idleState();
  return {
    state: async () => state,
    open: async () => state,
    close: async () => state,
    forget: async () => state,
    answerReplace: async () => state,
  };
}

function idleState(overrides: Partial<DeviceSyncState> = {}): DeviceSyncState {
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

function report(overrides: Partial<DeviceSyncState["result"] & object> = {}) {
  return {
    completedAt: "2026-12-21T12:00:00.000Z",
    durationMs: 8000,
    toPhone: null,
    toDesktop: null,
    warning: null,
    error: null,
    lost: false,
    ...overrides,
  };
}

function render(state: DeviceSyncState | null, bridge: DeviceSyncUiBridge | null = fakeBridge()): string {
  return renderToStaticMarkup(
    <DeviceSyncScreen bridge={bridge} initialState={state} now={NOW} />,
  );
}

describe("DeviceSyncScreen (desktop host)", () => {
  it("says sync is available in the apps when there is no bridge", () => {
    const html = render(null, null);
    expect(html).toContain("Синхронизация с телефоном");
    expect(html).toContain("Синхронизация доступна в приложениях");
  });

  it("idle shows «Принимать телефон», the last sync time and the paired phones", () => {
    const html = render(
      idleState({
        lastSyncAt: "2026-12-21T10:00:00.000Z",
        devices: [
          {
            id: "phone-1",
            name: "realme",
            platform: "android",
            createdAt: "2026-12-21T09:00:00.000Z",
            lastSyncAt: "2026-12-21T10:00:00.000Z",
          },
          {
            id: "phone-2",
            name: "старый телефон",
            platform: "android",
            createdAt: "2026-12-20T09:00:00.000Z",
            lastSyncAt: null,
          },
        ],
      }),
    );
    expect(html).toContain("Принимать телефон");
    expect(html).toContain("Последняя синхронизация");
    expect(html).toContain("Подключённые телефоны");
    expect(html).toContain("realme");
    expect(html).toContain("Забыть");
    expect(html).toContain("ещё не синхронизировался");
    expect(html).not.toContain("Введите этот код");
  });

  it("waiting shows the code, the expiry and the manual address", () => {
    const html = render(
      idleState({
        open: true,
        phase: "waiting",
        code: "482913",
        expiresAt: "2026-12-21T12:05:00.000Z",
        url: "http://192.168.1.5:51823",
      }),
    );
    expect(html).toContain("Введите этот код на телефоне:");
    expect(html).toContain("482913");
    expect(html).toContain("Код действует до");
    expect(html).toContain("http://192.168.1.5:51823");
    expect(html).toContain("Отменить");
    expect(html).not.toContain("Принимать телефон");
  });

  it("a pending replace asks to confirm or decline", () => {
    const html = render(
      idleState({
        open: true,
        phase: "waiting",
        code: "482913",
        pendingReplace: { deviceId: "phone-1", deviceName: "realme" },
      }),
    );
    expect(html).toContain("Телефон «realme» просит заменить данные на компьютере");
    expect(html).toContain("Подтвердить");
    expect(html).toContain("Отклонить");
  });

  it("a finished sync shows the summary and the message", () => {
    const html = render(
      idleState({
        open: true,
        phase: "done",
        code: "482913",
        message: "Замена данных подтверждена",
        result: report({
          toDesktop: {
            ...EMPTY,
            stubs: 87,
            contacts: 2,
            images: 5,
            ocr: 9,
            state: 12,
            hidden: 1,
            tags: 3,
            links: 4,
          },
        }),
      }),
    );
    expect(html).toContain("Готово за 8 с");
    expect(html).toContain(
      "Телефон → компьютер: вакансии 87, контакты 2, картинки 5, метки и заметки 12, теги 3, привязки тегов 4, скрытые работодатели 1, OCR 9",
    );
    expect(html).toContain("Компьютер → телефон: изменений нет");
    expect(html).toContain("Замена данных подтверждена");
    expect(html).toContain("Закрыть");
  });

  it("shows the catalogue progress while a sync is running", () => {
    const html = render(
      idleState({
        open: true,
        phase: "syncing",
        code: "482913",
        progress: { stage: "upload", done: 200, total: 895 },
      }),
    );
    expect(html).toContain("Принимаю картинки: 200 из 895");

    const exchange = render(
      idleState({
        open: true,
        phase: "syncing",
        code: "482913",
        progress: { stage: "exchange", done: 0, total: 1 },
      }),
    );
    expect(exchange).toContain("Обмен данными…");
  });

  it("hides a late progress line once the summary is shown", () => {
    const html = render(
      idleState({
        open: true,
        phase: "done",
        code: "482913",
        result: report({ toDesktop: { ...EMPTY, vacancies: 1, contacts: 1, images: 1, ocr: 1 } }),
        progress: { stage: "upload", done: 1, total: 1 },
      }),
    );
    expect(html).toContain("Готово за 8 с");
    expect(html).not.toContain("Принимаю картинки: 1 из 1");
  });
});
