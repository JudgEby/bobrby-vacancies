import { describe, expect, it } from "vitest";

import {
  DEVICE_SYNC_PROTOCOL,
  type ApplySummary,
  type SyncReport,
} from "../core/domain/device-sync";
import {
  formatDuration,
  formatElapsed,
  hasChanges,
  hostProgressLine,
  parseSyncReport,
  phoneActivityLine,
  progressLine,
  reportBody,
  reportHeadline,
  reportLines,
  serverActionLine,
  syncFinished,
  syncPercent,
  deviceSyncRunning,
} from "../lib/device-sync-view";

function summary(overrides: Partial<ApplySummary> = {}): ApplySummary {
  return {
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
    ...overrides,
  };
}

function report(overrides: Partial<SyncReport> = {}): SyncReport {
  return {
    completedAt: "2026-12-22T12:00:00.000Z",
    durationMs: 72000,
    toPhone: summary(),
    toDesktop: summary(),
    warning: null,
    error: null,
    lost: false,
    ...overrides,
  };
}

describe("device sync view texts", () => {
  it("bumps the protocol to 3", () => {
    expect(DEVICE_SYNC_PROTOCOL).toBe(3);
  });

  it("computes a weighted percent from the stage and its counters", () => {
    expect(syncPercent(null)).toBeNull();
    expect(syncPercent({ stage: "inventory", done: 0, total: 1 })).toBe(0);
    expect(syncPercent({ stage: "exchange", done: 0, total: 1 })).toBe(5);
    expect(syncPercent({ stage: "upload", done: 50, total: 100 })).toBe(40);
    expect(syncPercent({ stage: "download", done: 895, total: 895 })).toBe(100);
    expect(syncPercent({ stage: "exchange", done: 1, total: 0 })).toBe(30);
  });

  it("detects the moment a running sync finishes so the shell can refresh", () => {
    expect(syncFinished(false, false)).toBe(false);
    expect(syncFinished(false, true)).toBe(false);
    expect(syncFinished(true, true)).toBe(false);
    expect(syncFinished(true, false)).toBe(true);
  });

  it("reads a running sync from a desktop state for the sidebar strip", () => {
    expect(deviceSyncRunning(null)).toBe(false);
    expect(deviceSyncRunning({ open: false, phase: "idle" })).toBe(false);
    expect(deviceSyncRunning({ open: true, phase: "waiting" })).toBe(false);
    expect(deviceSyncRunning({ open: true, phase: "syncing" })).toBe(true);
    expect(deviceSyncRunning({ open: false, phase: "syncing" })).toBe(false);
  });

  it("writes the phone's own stage line", () => {
    expect(progressLine({ stage: "inventory", done: 0, total: 1 })).toBe("Сверка данных…");
    expect(progressLine({ stage: "exchange", done: 0, total: 1 })).toBe("Обмен данными…");
    expect(progressLine({ stage: "upload", done: 100, total: 300 })).toBe("Отдаю картинки: 100 из 300");
    expect(progressLine({ stage: "apply", done: 0, total: 1 })).toBe("Сохранение данных…");
    expect(progressLine({ stage: "download", done: 300, total: 895 })).toBe(
      "Принимаю картинки: 300 из 895",
    );
  });

  it("writes the desktop's own stage line in its own voice", () => {
    expect(hostProgressLine({ stage: "upload", done: 50, total: 300 })).toBe(
      "Принимаю картинки: 50 из 300",
    );
    expect(hostProgressLine({ stage: "download", done: 50, total: 300 })).toBe(
      "Отдаю картинки: 50 из 300",
    );
    expect(hostProgressLine({ stage: "exchange", done: 0, total: 1 })).toBe("Обмен данными…");
  });

  it("names what the phone is doing for the desktop screen", () => {
    expect(phoneActivityLine(null)).toBeNull();
    expect(phoneActivityLine({ stage: "exchange", done: 0, total: 1 })).toBe(
      "Телефон готовит данные…",
    );
    expect(phoneActivityLine({ stage: "apply", done: 0, total: 1 })).toBe(
      "Телефон сохраняет данные…",
    );
    expect(phoneActivityLine({ stage: "upload", done: 50, total: 300 })).toBe(
      "Телефон отдаёт картинки: 50 из 300",
    );
    expect(phoneActivityLine({ stage: "download", done: 50, total: 300 })).toBe(
      "Телефон принимает картинки: 50 из 300",
    );
  });

  it("names what the computer is doing for the phone screen", () => {
    expect(serverActionLine("receiving")).toBe("Компьютер сохраняет данные…");
    expect(serverActionLine("building")).toBe("Компьютер собирает данные для телефона…");
    expect(serverActionLine("images-in")).toBe("Компьютер принимает картинки…");
    expect(serverActionLine("images-out")).toBe("Компьютер отдаёт картинки…");
    expect(serverActionLine("awaiting-confirm")).toBe("Ждём подтверждения на компьютере…");
    expect(serverActionLine("waiting-phone")).toBe("Компьютер ждёт телефон…");
    expect(serverActionLine("idle")).toBeNull();
    expect(serverActionLine(null)).toBeNull();
  });

  it("formats durations in Russian short form", () => {
    expect(formatDuration(8000)).toBe("8 с");
    expect(formatDuration(1500)).toBe("2 с");
    expect(formatDuration(72000)).toBe("1 мин 12 с");
    expect(formatDuration(120000)).toBe("2 мин");
  });

  it("formats the running sync clock as minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(14000)).toBe("0:14");
    expect(formatElapsed(65000)).toBe("1:05");
  });

  it("tells whether a summary changed anything", () => {
    expect(hasChanges(summary())).toBe(false);
    expect(hasChanges(summary({ links: 1 }))).toBe(true);
    expect(hasChanges(summary({ dropped: 2 }))).toBe(true);
  });

  it("prints a two-way report with the directions, counting stubs as vacancies", () => {
    const result = report({
      toPhone: summary({
        stubs: 10,
        vacancies: 994,
        contacts: 2004,
        images: 895,
        state: 964,
        tags: 22,
        links: 310,
        hidden: 3,
        ocr: 1734,
      }),
    });
    expect(reportHeadline(result)).toBe("Готово за 1 мин 12 с");
    expect(reportLines(result)).toEqual([
      "Компьютер → телефон: вакансии 1004, контакты 2004, картинки 895, метки и заметки 964, теги 22, привязки тегов 310, скрытые работодатели 3, OCR 1734",
      "Телефон → компьютер: изменений нет",
    ]);
  });

  it("splits a two-way report into labelled directions and count chips", () => {
    const result = report({
      toPhone: summary({
        stubs: 10,
        vacancies: 994,
        contacts: 2004,
        images: 895,
        state: 964,
        tags: 22,
        links: 310,
        hidden: 3,
        ocr: 1734,
      }),
    });
    expect(reportBody(result)).toEqual({
      kind: "directions",
      directions: [
        {
          label: "Компьютер → телефон",
          items: [
            "вакансии 1004",
            "контакты 2004",
            "картинки 895",
            "метки и заметки 964",
            "теги 22",
            "привязки тегов 310",
            "скрытые работодатели 3",
            "OCR 1734",
          ],
        },
        { label: "Телефон → компьютер", items: [] },
      ],
    });
  });

  it("returns the empty report body when both directions have no changes", () => {
    expect(reportBody(report({ durationMs: 8000 }))).toEqual({
      kind: "empty",
      text: "Изменений нет — устройства уже совпадали",
    });
  });

  it("keeps dropped rows and their order in the report body", () => {
    const result = report({ toDesktop: summary({ state: 1, dropped: 2 }) });
    expect(reportBody(result)).toEqual({
      kind: "directions",
      directions: [
        { label: "Компьютер → телефон", items: [] },
        { label: "Телефон → компьютер", items: ["метки и заметки 1", "пропущено 2"] },
      ],
    });
  });

  it("says nothing changed when both directions are empty", () => {
    const result = report({ durationMs: 8000 });
    expect(reportHeadline(result)).toBe("Готово за 8 с");
    expect(reportLines(result)).toEqual(["Изменений нет — устройства уже совпадали"]);
  });

  it("prints dropped rows only when there are some", () => {
    const result = report({ toDesktop: summary({ state: 1, dropped: 2 }) });
    expect(reportLines(result)).toEqual([
      "Компьютер → телефон: изменений нет",
      "Телефон → компьютер: метки и заметки 1, пропущено 2",
    ]);
  });

  it("heads a failed sync with «Не удалось» and keeps the reason out of the direction lines", () => {
    const result = report({ error: "Компьютер не отвечает" });
    expect(reportHeadline(result)).toBe("Не удалось за 1 мин 12 с");
    expect(reportLines(result).join(" ")).not.toContain("Компьютер не отвечает");
  });

  it("reads a saved report back and ignores broken JSON", () => {
    expect(parseSyncReport(null)).toBeNull();
    expect(parseSyncReport("not json")).toBeNull();
    expect(parseSyncReport(JSON.stringify({ foo: 1 }))).toBeNull();
    expect(parseSyncReport(JSON.stringify({ toPhone: null, toDesktop: null, durationMs: 5 }))).toBeNull();
    expect(
      parseSyncReport(
        JSON.stringify({
          stubs: 0,
          vacancies: 1,
          contacts: 0,
          images: 0,
          ocr: 0,
          state: 0,
          hidden: 0,
          tags: 0,
          links: 0,
          dropped: 0,
        }),
      ),
    ).toBeNull();
    const saved = report({ toPhone: summary({ images: 3 }) });
    expect(parseSyncReport(JSON.stringify(saved))).toEqual(saved);
  });
});
