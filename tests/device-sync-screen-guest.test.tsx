import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DeviceSyncScreen } from "../app/_components/device-sync-screen";
import type {
  DeviceSyncGuestBridge,
  DeviceSyncGuestState,
} from "../lib/device-sync-types";

const NOW = new Date("2026-12-21T12:00:00.000Z");

function guestState(overrides: Partial<DeviceSyncGuestState> = {}): DeviceSyncGuestState {
  return {
    paired: null,
    discovered: [],
    searching: false,
    syncing: false,
    waitingForConfirm: false,
    progress: null,
    result: null,
    message: null,
    messageTone: null,
    startedAt: null,
    peerActivity: null,
    serverPhase: null,
    lastReport: null,
    prefillAddress: null,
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

function fakeGuestBridge(): DeviceSyncGuestBridge {
  const state = guestState();
  return {
    state: async () => state,
    discover: async () => state,
    pair: async () => state,
    sync: async () => state,
    forget: async () => state,
  };
}

function render(
  state: DeviceSyncGuestState | null,
  options: { choiceOpen?: boolean; bridge?: DeviceSyncGuestBridge | null } = {},
): string {
  return renderToStaticMarkup(
    <DeviceSyncScreen
      role="guest"
      guestBridge={options.bridge === undefined ? fakeGuestBridge() : options.bridge}
      initialGuestState={state}
      initialChoiceOpen={options.choiceOpen ?? false}
      now={NOW}
    />,
  );
}

describe("DeviceSyncScreen (Android guest)", () => {
  it("unpaired shows the discovered computers, the manual address and the code fields", () => {
    const html = render(
      guestState({
        discovered: [{ address: "192.168.1.5", port: 51823, name: "Мой ПК", protocol: 1 }],
      }),
    );
    expect(html).toContain("Синхронизация с компьютером");
    expect(html).toContain("Найти компьютер");
    expect(html).toContain("Мой ПК — 192.168.1.5:51823");
    expect(html).toContain("Адрес компьютера");
    expect(html).toContain("192.168.1.5:51823");
    expect(html).toContain("Код с компьютера");
    expect(html).toContain("Подключить");
  });

  it("paired shows the computer, the last sync time and the sync and replace buttons", () => {
    const html = render(
      guestState({
        paired: {
          id: "pc-1",
          name: "Мой ПК",
          lastSyncAt: "2026-12-20T10:00:00.000Z",
          firstSync: false,
        },
      }),
    );
    expect(html).toContain("Мой ПК");
    expect(html).toContain("Последняя синхронизация");
    expect(html).toContain("Синхронизировать");
    expect(html).toContain("Заменить данные…");
    expect(html).toContain("Найти компьютер заново");
    expect(html).toContain("Забыть компьютер");
    expect(html).not.toContain("Что сделать с данными?");
  });

  it("the first sync dialog offers merge and both replacement directions", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: null, firstSync: true },
      }),
      { choiceOpen: true },
    );
    expect(html).toContain("Что сделать с данными?");
    expect(html).toContain("Объединить данные");
    expect(html).toContain("Заменить данные на телефоне данными с компьютера");
    expect(html).toContain("Заменить данные на компьютере данными с телефона");
    expect(html).toContain("Отмена");
  });

  it("shows the waiting note while the desktop is asked to confirm a replace", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: "2026-12-20T10:00:00.000Z", firstSync: false },
        waitingForConfirm: true,
        syncing: true,
      }),
    );
    expect(html).toContain("Подтвердите замену на компьютере…");
  });

  it("shows the summary and the clock warning after a sync", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: "2026-12-21T12:00:00.000Z", firstSync: false },
        result: {
          completedAt: "2026-12-21T12:00:00.000Z",
          durationMs: 8000,
          toPhone: {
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
          toDesktop: EMPTY,
          warning:
            "Часы на телефоне спешат на 10 мин по сравнению с компьютером — порядок правок может нарушиться.",
          error: null,
          lost: false,
        },
      }),
    );
    expect(html).toContain("Готово за 8 с");
    expect(html).toContain(
      "Компьютер → телефон: вакансии 87, контакты 2, картинки 5, метки и заметки 12, теги 3, привязки тегов 4, скрытые работодатели 1, OCR 9",
    );
    expect(html).toContain("Телефон → компьютер: изменений нет");
    expect(html).toContain("Часы на телефоне спешат на 10 мин");
  });

  it("shows the catalogue progress while syncing", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: "2026-12-20T10:00:00.000Z", firstSync: false },
        syncing: true,
        progress: { stage: "download", done: 200, total: 895 },
      }),
    );
    expect(html).toContain("Принимаю картинки: 200 из 895");
    expect(html).not.toContain("Синхронизирую…");
  });

  it("shows a failure message exactly once", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: "2026-12-21T12:00:00.000Z", firstSync: false },
        message: "Компьютер недоступен: ECONNREFUSED",
      }),
    );
    expect(html.split("Компьютер недоступен: ECONNREFUSED").length - 1).toBe(1);
  });

  it("shows the phone's stage, percent, elapsed time and what the computer is doing", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: "2026-12-20T10:00:00.000Z", firstSync: false },
        syncing: true,
        progress: { stage: "upload", done: 100, total: 300 },
        serverPhase: "receiving",
        startedAt: "2026-12-21T11:59:46.000Z",
      }),
    );
    expect(html).toContain("Отдаю картинки: 100 из 300");
    expect(html).toContain("37%");
    expect(html).toContain("идёт 0:14");
    expect(html).toContain("Компьютер сохраняет данные…");
    expect(html).toContain('role="progressbar"');
  });

  it("offers the saved address prefilled and the explanation when the computer forgot the phone", () => {
    const html = render(
      guestState({
        prefillAddress: "http://192.168.1.5:51823",
        message: "Компьютер больше не узнаёт этот телефон — введите новый код с компьютера",
      }),
    );
    expect(html).toContain('value="http://192.168.1.5:51823"');
    expect(html).toContain("Компьютер больше не узнаёт этот телефон");
  });

  it("shows the saved last report on the paired screen", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: "2026-12-20T10:00:00.000Z", firstSync: false },
        lastReport: {
          completedAt: "2026-12-21T12:00:00.000Z",
          durationMs: 8000,
          toPhone: { ...EMPTY, state: 12 },
          toDesktop: EMPTY,
          warning: null,
          error: null,
          lost: false,
        },
      }),
    );
    expect(html).toContain("Прошлая синхронизация");
    expect(html).toContain("Готово за 8 с");
    expect(html).toContain("Компьютер → телефон: метки и заметки 12");
  });

  it("says sync is available in the apps when there is no guest bridge", () => {
    const html = render(null, { bridge: null });
    expect(html).toContain("Синхронизация доступна в приложении для Android");
  });
});
