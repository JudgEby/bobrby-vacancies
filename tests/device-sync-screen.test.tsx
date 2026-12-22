import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DeviceSyncScreen, syncScreenEntered, syncScreenLeft } from "../app/_components/device-sync-screen";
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
    newCode: async () => state,
    acknowledge: async () => state,
    leave: async () => state,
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
    expect(html).toContain('class="device-sync-card device-sync-idle"');
    expect(html).toContain("Принимать телефон");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-primary"[^>]*>Принимать телефон<\/button>/,
    );
    expect(html).toContain("Последняя синхронизация");
    expect(html).toContain('class="device-sync-card device-sync-devices"');
    expect(html).toContain("Подключённые телефоны");
    expect(html).toContain("realme");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-danger-quiet"[^>]*>Забыть<\/button>/,
    );
    expect(html).toContain("ещё не синхронизировался");
    expect(html).not.toContain("Введите этот код");
    expect(html).not.toContain("Забыть телефон");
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
    expect(html).toContain('class="device-sync-card device-sync-waiting"');
    expect(html).toContain('class="device-sync-code-block"');
    expect(html).toContain("Введите этот код на телефоне:");
    expect(html).toContain('<p class="device-sync-code" aria-label="Код подключения">482913</p>');
    expect(html).toContain("Код действует ещё 5:00");
    expect(html).toContain(
      '<p class="device-sync-address-value"><code>http://192.168.1.5:51823</code></p>',
    );
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-secondary"[^>]*>Отменить<\/button>/,
    );
    expect(html).not.toContain("Принимать телефон");
  });

  it("shows an expired code as expired with a «Новый код» button", () => {
    const html = render(
      idleState({
        open: true,
        phase: "waiting",
        code: "482913",
        expiresAt: "2026-12-21T11:58:00.000Z",
        codeExpired: true,
      }),
    );
    expect(html).toContain("Код истёк");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-primary"[^>]*>Новый код<\/button>/,
    );
    expect(html).not.toContain("482913");
  });

  it("says when five wrong codes closed pairing until a new code is issued", () => {
    const html = render(
      idleState({
        open: true,
        phase: "waiting",
        code: "482913",
        expiresAt: "2026-12-21T12:04:00.000Z",
        codeBlocked: true,
      }),
    );
    expect(html).toContain("Слишком много неверных попыток");
    expect(html).toContain("Новый код");
    expect(html).not.toContain("482913");
  });

  it("disables forgetting a paired phone while a sync is running", () => {
    const html = render(
      idleState({
        open: true,
        phase: "syncing",
        code: "482913",
        expiresAt: "2026-12-21T12:05:00.000Z",
        progress: { stage: "upload", done: 50, total: 100 },
        devices: [
          {
            id: "phone-1",
            name: "realme",
            platform: "android",
            createdAt: "2026-12-21T09:00:00.000Z",
            lastSyncAt: "2026-12-21T10:00:00.000Z",
          },
        ],
      }),
    );
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-danger-quiet"[^>]*disabled=""[^>]*>Забыть<\/button>/,
    );
  });

  it("shows a running sync with its bar, percent, elapsed time and the phone's activity", () => {
    const html = render(
      idleState({
        open: true,
        phase: "syncing",
        code: "482913",
        progress: { stage: "upload", done: 300, total: 895 },
        peerActivity: { stage: "apply", done: 0, total: 1 },
        startedAt: "2026-12-21T11:59:46.000Z",
      }),
    );
    expect(html).toContain("device-sync-progress-head");
    expect(html).toContain("Принимаю картинки: 300 из 895");
    expect(html).toContain('<span class="device-sync-percent">37%</span>');
    expect(html).toContain('<span class="device-sync-elapsed">идёт 0:14</span>');
    expect(html).toContain("Телефон сохраняет данные…");
    expect(html).toContain('role="progressbar"');
  });

  it("shows the saved last report on the idle screen", () => {
    const html = render(
      idleState({
        lastReport: report({
          toPhone: {
            ...EMPTY,
            vacancies: 1004,
            contacts: 2004,
            images: 895,
            state: 964,
            tags: 22,
            links: 310,
            hidden: 3,
            ocr: 1734,
          },
        }),
      }),
    );
    expect(html).toContain("Прошлая синхронизация");
    expect(html).toContain("Готово за 8 с");
    expect(html).toContain("Компьютер → телефон");
    expect(html).toContain('<li class="device-sync-count">вакансии 1004</li>');
    expect(html).toContain('<li class="device-sync-count">OCR 1734</li>');
    expect(html).toContain("Телефон → компьютер");
    expect(html).toContain("изменений нет");
  });

  it("leaves the screen through leave and acknowledges the result on entry", async () => {
    const calls: string[] = [];
    const bridge = {
      ...fakeBridge(),
      acknowledge: async () => {
        calls.push("acknowledge");
        return idleState();
      },
      leave: async () => {
        calls.push("leave");
        return idleState();
      },
    };
    syncScreenEntered(bridge);
    syncScreenLeft(bridge);
    syncScreenEntered(null);
    syncScreenLeft(null);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(["acknowledge", "leave"]);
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
    expect(html).toContain('class="device-sync-card device-sync-confirm"');
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("Телефон «realme» просит заменить данные на компьютере");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-danger"[^>]*>Подтвердить<\/button>/,
    );
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-secondary"[^>]*>Отклонить<\/button>/,
    );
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
    expect(html).toContain("Телефон → компьютер");
    for (const item of [
      "вакансии 87",
      "контакты 2",
      "картинки 5",
      "метки и заметки 12",
      "теги 3",
      "привязки тегов 4",
      "скрытые работодатели 1",
      "OCR 9",
    ]) {
      expect(html).toContain(`<li class="device-sync-count">${item}</li>`);
    }
    expect(html).toContain("Компьютер → телефон");
    expect(html).toContain("изменений нет");
    expect(html).toContain("Замена данных подтверждена");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-secondary"[^>]*>Закрыть<\/button>/,
    );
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
