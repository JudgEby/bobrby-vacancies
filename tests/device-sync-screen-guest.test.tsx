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
  options: { choiceOpen?: boolean; searched?: boolean; bridge?: DeviceSyncGuestBridge | null } = {},
): string {
  return renderToStaticMarkup(
    <DeviceSyncScreen
      role="guest"
      guestBridge={options.bridge === undefined ? fakeGuestBridge() : options.bridge}
      initialGuestState={state}
      initialChoiceOpen={options.choiceOpen ?? false}
      initialSearched={options.searched ?? false}
      now={NOW}
    />,
  );
}

const PAIRED = {
  id: "pc-1",
  name: "Мой ПК",
  lastSyncAt: "2026-12-20T10:00:00.000Z",
  firstSync: false,
};

describe("DeviceSyncScreen (Android guest)", () => {
  it("unpaired shows the discovered computers, the manual address and the code fields", () => {
    const html = render(
      guestState({
        discovered: [{ address: "192.168.1.5", port: 51823, name: "Мой ПК", protocol: 1 }],
      }),
    );
    expect(html).toContain("Синхронизация с компьютером");
    expect(html).toContain("Найти компьютер");
    expect(html).toContain("Найденные компьютеры");
    expect(html).toContain("Мой ПК — 192.168.1.5:51823");
    expect(html).toContain('<span class="device-sync-field-label">Адрес компьютера</span>');
    expect(html).toContain('<span class="device-sync-field-label">Код с компьютера</span>');
    expect(html).toContain("192.168.1.5:51823");
    expect(html).toContain("Подключить");
    expect(html).toContain("device-sync-steps");
    expect(html).toContain("На компьютере откройте «Синхронизация» и нажмите «Принимать телефон».");
    expect(html).toContain("Оба устройства должны быть в одной сети Wi-Fi.");
    expect(html).toContain("или ввести вручную");
    expect(html).toContain('class="device-sync-button device-sync-button-primary"');
  });

  it("shows the empty-search hint only after a search found nothing and no error explains it", () => {
    const empty = render(guestState(), { searched: true });
    expect(empty).toContain("Компьютеры не найдены.");
    expect(empty).toContain("нажата кнопка «Принимать телефон»");

    const searching = render(guestState({ searching: true }), { searched: true });
    expect(searching).not.toContain("Компьютеры не найдены.");

    const withMessage = render(
      guestState({
        message: "Компьютер больше не узнаёт этот телефон — введите новый код с компьютера",
        messageTone: "error",
      }),
      { searched: true },
    );
    expect(withMessage).not.toContain("Компьютеры не найдены.");

    const withFound = render(
      guestState({
        discovered: [{ address: "192.168.1.5", port: 51823, name: "Мой ПК", protocol: 1 }],
      }),
      { searched: true },
    );
    expect(withFound).not.toContain("Компьютеры не найдены.");
  });

  it("highlights the found computer matching the address and marks it pressed", () => {
    const html = render(
      guestState({
        discovered: [
          { address: "192.168.1.5", port: 51823, name: "Мой ПК", protocol: 1 },
          { address: "192.168.1.7", port: 5012, name: "Старый ПК", protocol: 1 },
        ],
        prefillAddress: "192.168.1.5:51823",
      }),
    );
    expect(html).toContain('class="device-sync-found is-selected"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("device-sync-found-mark");
  });

  it("shows the searching label and disables the search button while discovery runs", () => {
    const html = render(guestState({ searching: true }));
    expect(html).toContain("Ищу компьютеры…");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ищу компьютеры…<\/button>/);
  });

  it("paired shows the computer card, the actions and the danger zone", () => {
    const html = render(guestState({ paired: PAIRED }));
    expect(html).toContain('<p class="device-sync-device-name">Мой ПК</p>');
    expect(html).toContain("Последняя синхронизация");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-primary"[^>]*>Синхронизировать<\/button>/,
    );
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-secondary"[^>]*>Заменить данные…<\/button>/,
    );
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-secondary"[^>]*>Найти компьютер заново<\/button>/,
    );
    expect(html).toContain("Опасная зона");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-danger-quiet"[^>]*>Забыть компьютер<\/button>/,
    );
    expect(html).not.toContain("Что сделать с данными?");
    expect(html).not.toContain("Данные на телефоне останутся");
  });

  it("shows the searching label and disables the discover action while a paired search runs", () => {
    const html = render(guestState({ paired: PAIRED, searching: true }));
    expect(html).toContain("Ищу компьютер…");
    expect(html).not.toContain("Найти компьютер заново");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ищу компьютер…<\/button>/);
  });

  it("disables the sync actions while a sync runs", () => {
    const html = render(
      guestState({
        paired: PAIRED,
        syncing: true,
        progress: { stage: "download", done: 200, total: 895 },
      }),
    );
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Синхронизировать<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Заменить данные…<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Забыть компьютер<\/button>/);
  });

  it("the first sync choice shows radio cards, the recommended merge and the badges", () => {
    const html = render(
      guestState({
        paired: { id: "pc-1", name: "Мой ПК", lastSyncAt: null, firstSync: true },
      }),
      { choiceOpen: true },
    );
    expect(html).toContain("Что сделать с данными?");
    expect(html).toContain("<fieldset");
    expect(html).toContain("<legend");
    expect(html.split('name="device-sync-mode"').length - 1).toBe(3);
    expect(html).toContain('value="merge"');
    expect(html.split('checked=""').length - 1).toBe(1);
    expect(html).toContain("Объединить данные");
    expect(html).toContain("Рекомендуется");
    expect(html).toContain("Заменить данные на телефоне данными с компьютера");
    expect(html).toContain("Сотрёт данные телефона");
    expect(html).toContain("Заменить данные на компьютере данными с телефона");
    expect(html).toContain("Сотрёт данные компьютера");
    expect(html).toMatch(
      /<button[^>]*class="device-sync-button device-sync-button-primary"[^>]*>Продолжить<\/button>/,
    );
    expect(html).toContain("Отмена");
    // A replacement is never one tap away: its confirm step is not rendered yet.
    expect(html).not.toContain("Заменить данные на телефоне?");
    expect(html).not.toContain("Все метки, заметки, теги, вакансии и картинки");
  });

  it("shows the waiting note while the desktop is asked to confirm a replace", () => {
    const html = render(
      guestState({
        paired: PAIRED,
        waitingForConfirm: true,
        syncing: true,
      }),
    );
    expect(html).toContain("Подтвердите замену на компьютере…");
  });

  it("shows the summary as direction cards with count chips and the clock warning", () => {
    const html = render(
      guestState({
        paired: { ...PAIRED, lastSyncAt: "2026-12-21T12:00:00.000Z" },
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
    expect(html).toContain("Компьютер → телефон");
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
    expect(html).toContain("изменений нет");
    expect(html).toContain("Часы на телефоне спешат на 10 мин");
    expect(html).toContain("device-sync-notice is-warning");
  });

  it("shows the catalogue progress while syncing", () => {
    const html = render(
      guestState({
        paired: PAIRED,
        syncing: true,
        progress: { stage: "download", done: 200, total: 895 },
      }),
    );
    expect(html).toContain("Принимаю картинки: 200 из 895");
    expect(html).not.toContain("Синхронизирую…");
  });

  it("shows a failure message exactly once as an error", () => {
    const html = render(
      guestState({
        paired: { ...PAIRED, lastSyncAt: "2026-12-21T12:00:00.000Z" },
        message: "Компьютер недоступен: ECONNREFUSED",
        messageTone: "error",
      }),
    );
    expect(html.split("Компьютер недоступен: ECONNREFUSED").length - 1).toBe(1);
    expect(html).toContain('class="device-sync-error"');
  });

  it("styles calm and warning messages as notices instead of errors", () => {
    const info = render(
      guestState({ paired: PAIRED, message: "Адрес компьютера обновлён", messageTone: "info" }),
    );
    expect(info).toContain('class="device-sync-notice is-info"');
    expect(info).not.toContain('class="device-sync-error"');

    const warning = render(
      guestState({
        paired: PAIRED,
        message: "Компьютер не найден в сети",
        messageTone: "warning",
      }),
    );
    expect(warning).toContain('class="device-sync-notice is-warning"');
    expect(warning).not.toContain('class="device-sync-error"');

    const lost = render(
      guestState({
        message: "Компьютер больше не узнаёт этот телефон — введите новый код с компьютера",
        messageTone: "error",
      }),
    );
    expect(lost).toContain('class="device-sync-error"');
  });

  it("shows the phone's stage, percent, elapsed time and what the computer is doing", () => {
    const html = render(
      guestState({
        paired: PAIRED,
        syncing: true,
        progress: { stage: "upload", done: 100, total: 300 },
        serverPhase: "receiving",
        startedAt: "2026-12-21T11:59:46.000Z",
      }),
    );
    expect(html).toContain("device-sync-progress-head");
    expect(html).toContain("Отдаю картинки: 100 из 300");
    expect(html).toContain('<span class="device-sync-percent">37%</span>');
    expect(html).toContain('<span class="device-sync-elapsed">идёт 0:14</span>');
    expect(html).toContain("Компьютер сохраняет данные…");
    expect(html).toContain('role="progressbar"');
  });

  it("offers the saved address prefilled and the explanation when the computer forgot the phone", () => {
    const html = render(
      guestState({
        prefillAddress: "http://192.168.1.5:51823",
        message: "Компьютер больше не узнаёт этот телефон — введите новый код с компьютера",
        messageTone: "error",
      }),
    );
    expect(html).toContain('value="http://192.168.1.5:51823"');
    expect(html).toContain("Компьютер больше не узнаёт этот телефон");
  });

  it("shows the saved last report as direction cards", () => {
    const html = render(
      guestState({
        paired: PAIRED,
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
    expect(html).toContain("Компьютер → телефон");
    expect(html).toContain('<li class="device-sync-count">метки и заметки 12</li>');
    expect(html).toContain("Телефон → компьютер");
    expect(html).toContain("изменений нет");
  });

  it("says sync is available in the apps when there is no guest bridge", () => {
    const html = render(null, { bridge: null });
    expect(html).toContain("Синхронизация доступна в приложении для Android");
  });
});
