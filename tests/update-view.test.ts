import { describe, expect, it } from "vitest";

import { updateFooterButton, updateNeedsCheck, updateView } from "../lib/update-view";
import { initialUpdateState, type UpdateState } from "../lib/update-types";

function state(overrides: Partial<UpdateState> = {}): UpdateState {
  return { ...initialUpdateState("1.0.0"), ...overrides };
}

describe("updateView", () => {
  it("shows a checking dialog while idle or checking", () => {
    for (const phase of ["idle", "checking"] as const) {
      const view = updateView(state({ phase }));
      expect(view.title).toBe("Проверка обновлений");
      expect(view.message).toContain("не вышла ли новая версия");
      expect(view.confirm).toBeNull();
      expect(view.close).toEqual({ action: "close", label: "Закрыть" });
      expect(view.busy).toBe(true);
    }
  });

  it("says the installed version is the latest when up to date", () => {
    const view = updateView(state({ phase: "upToDate" }));
    expect(view.title).toBe("Обновление не требуется");
    expect(view.message).toContain("1.0.0");
    expect(view.confirm).toBeNull();
    expect(view.close).toEqual({ action: "close", label: "Закрыть" });
    expect(view.busy).toBe(false);
  });

  it("offers the new version with its notes, versions and two buttons", () => {
    const view = updateView(
      state({
        phase: "available",
        latestVersion: "1.2.0",
        notes: "Что нового:\n- быстрее сбор\n",
        totalBytes: 5 * 1024 * 1024,
      }),
    );
    expect(view.title).toBe("Доступно обновление 1.2.0");
    expect(view.message).toContain("установит новую версию");
    expect(view.message).toContain("останутся на месте");
    expect(view.versions).toBe("Сейчас установлена версия 1.0.0. Новая версия — 1.2.0.");
    expect(view.notes).toBe("Что нового:\n- быстрее сбор");
    expect(view.confirm).toEqual({ kind: "install", label: "Обновить сейчас" });
    expect(view.close).toEqual({ action: "close", label: "Позже" });
    expect(view.progress).toBeNull();
    expect(view.busy).toBe(false);
  });

  it("omits empty notes", () => {
    const view = updateView(
      state({ phase: "available", latestVersion: "1.2.0", notes: "   " }),
    );
    expect(view.notes).toBeNull();
  });

  it("shows download progress in megabytes and offers to cancel", () => {
    const view = updateView(
      state({
        phase: "downloading",
        latestVersion: "1.2.0",
        notes: "Заметки",
        receivedBytes: 1024 * 1024,
        totalBytes: 4 * 1024 * 1024,
      }),
    );
    expect(view.title).toBe("Загружается обновление 1.2.0");
    expect(view.message).toContain("проверит его и установит новую версию");
    expect(view.message).not.toContain("закроется");
    expect(view.progress).toBeCloseTo(0.25);
    expect(view.progressText).toBe("1,0 из 4,0 МБ");
    expect(view.confirm).toBeNull();
    expect(view.close).toEqual({ action: "cancel", label: "Отменить загрузку" });
    expect(view.busy).toBe(true);
    expect(view.notes).toBeNull();
  });

  it("describes preparing the update and offers to cancel it", () => {
    const view = updateView(
      state({
        phase: "preparing",
        latestVersion: "1.2.0",
        receivedBytes: 4096,
        totalBytes: 4096,
      }),
    );
    expect(view.title).toBe("Подготовка обновления");
    expect(view.message).toContain("Распаковываем");
    expect(view.confirm).toBeNull();
    expect(view.close).toEqual({ action: "cancel", label: "Отменить подготовку" });
    expect(view.busy).toBe(true);
    expect(view.progress).toBeNull();
  });

  it("handles an unknown total size without a fraction", () => {
    const view = updateView(
      state({
        phase: "downloading",
        latestVersion: "1.2.0",
        receivedBytes: 512 * 1024,
        totalBytes: 0,
      }),
    );
    expect(view.progress).toBeNull();
    expect(view.progressText).toBe("0,5 МБ");
  });

  it("clamps progress and shows installing without buttons", () => {
    const downloading = updateView(
      state({
        phase: "downloading",
        latestVersion: "1.2.0",
        receivedBytes: 10,
        totalBytes: 4,
      }),
    );
    expect(downloading.progress).toBe(1);

    const installing = updateView(
      state({ phase: "installing", latestVersion: "1.2.0", totalBytes: 4096, receivedBytes: 4096 }),
    );
    expect(installing.title).toBe("Установка обновления");
    expect(installing.message).toContain("Устанавливаем новую версию");
    expect(installing.message).toContain("останутся на месте");
    expect(installing.message).not.toContain("закроется");
    expect(installing.confirm).toBeNull();
    expect(installing.close).toBeNull();
    expect(installing.busy).toBe(true);
  });

  it("explains each check error in plain words with a check retry", () => {
    const network = updateView(
      state({ phase: "error", error: { code: "network", retry: "check" } }),
    );
    expect(network.title).toBe("Не удалось проверить обновления");
    expect(network.message).toContain("интернет");
    expect(network.confirm).toEqual({ kind: "check", label: "Проверить снова" });
    expect(network.close).toEqual({ action: "close", label: "Закрыть" });

    const noAsset = updateView(
      state({ phase: "error", error: { code: "no-asset", retry: "check" } }),
    );
    expect(noAsset.title).toBe("Обновление не найдено");
    expect(noAsset.confirm).toEqual({ kind: "check", label: "Проверить снова" });
  });

  it("explains each install error and offers to retry", () => {
    const checksum = updateView(
      state({
        phase: "error",
        latestVersion: "1.2.0",
        error: { code: "checksum", retry: "install" },
      }),
    );
    expect(checksum.title).toBe("Файл обновления повреждён");
    expect(checksum.message).toContain("контрольной суммой");
    expect(checksum.message).toContain("осталась прежней");
    expect(checksum.confirm).toEqual({ kind: "install", label: "Повторить" });
    expect(checksum.versions).toContain("1.2.0");

    const download = updateView(
      state({ phase: "error", error: { code: "download", retry: "install" } }),
    );
    expect(download.title).toBe("Не удалось скачать обновление");
    expect(download.confirm).toEqual({ kind: "install", label: "Повторить" });

    const extract = updateView(
      state({ phase: "error", error: { code: "extract", retry: "install" } }),
    );
    expect(extract.title).toBe("Не удалось подготовить обновление");
    expect(extract.confirm).toEqual({ kind: "install", label: "Повторить" });

    const launch = updateView(
      state({ phase: "error", error: { code: "launch", retry: "install" } }),
    );
    expect(launch.title).toBe("Не удалось запустить установку");
    expect(launch.confirm).toEqual({ kind: "install", label: "Повторить" });

    const install = updateView(
      state({ phase: "error", error: { code: "install", retry: "install" } }),
    );
    expect(install.title).toBe("Не удалось запустить установку");
    expect(install.message).toContain("Системный установщик не открылся");
    expect(install.confirm).toEqual({ kind: "install", label: "Повторить" });

    const permission = updateView(
      state({ phase: "error", error: { code: "permission", retry: "install" } }),
    );
    expect(permission.title).toBe("Нужно разрешение");
    expect(permission.message).toContain("Разрешите этой программе установку приложений");
    expect(permission.message).toContain("Повторить");
    expect(permission.confirm).toEqual({ kind: "install", label: "Повторить" });
    expect(permission.close).toEqual({ action: "close", label: "Закрыть" });

    const crawl = updateView(
      state({
        phase: "error",
        latestVersion: "1.2.0",
        error: { code: "crawl-running", retry: "install" },
      }),
    );
    expect(crawl.title).toBe("Идёт сбор вакансий");
    expect(crawl.message).toContain("Дождитесь его окончания");
    expect(crawl.confirm).toEqual({ kind: "install", label: "Повторить" });

    const unknown = updateView(
      state({ phase: "error", error: { code: "unknown", retry: "install" } }),
    );
    expect(unknown.title).toBe("Не удалось обновить программу");
    expect(unknown.message).toContain("осталась прежней");
  });
});

describe("updateFooterButton", () => {
  it("shows the button with the new version only while an update is on offer", () => {
    expect(updateFooterButton(state({ phase: "available", latestVersion: "1.2.0" }))).toEqual({
      badge: "1.2.0",
    });
    expect(updateFooterButton(state({ phase: "available", latestVersion: null }))).toEqual({
      badge: null,
    });
  });

  it("hides the button until a newer version is available", () => {
    for (const phase of [
      "idle",
      "checking",
      "upToDate",
      "downloading",
      "preparing",
      "installing",
      "error",
    ] as const) {
      expect(updateFooterButton(state({ phase, latestVersion: "1.2.0" }))).toBeNull();
    }
  });
});

describe("updateNeedsCheck", () => {
  it("asks GitHub when no answer is known yet", () => {
    expect(updateNeedsCheck(null)).toBe(true);
    expect(updateNeedsCheck(state({ phase: "idle" }))).toBe(true);
    expect(updateNeedsCheck(state({ phase: "upToDate" }))).toBe(true);
    expect(
      updateNeedsCheck(
        state({ phase: "error", error: { code: "network", retry: "check" } }),
      ),
    ).toBe(true);
  });

  it("keeps the known answer instead of checking again", () => {
    expect(updateNeedsCheck(state({ phase: "available", latestVersion: "1.2.0" }))).toBe(false);
    expect(updateNeedsCheck(state({ phase: "checking" }))).toBe(false);
    expect(updateNeedsCheck(state({ phase: "downloading" }))).toBe(false);
    expect(updateNeedsCheck(state({ phase: "preparing" }))).toBe(false);
    expect(updateNeedsCheck(state({ phase: "installing" }))).toBe(false);
    expect(
      updateNeedsCheck(
        state({ phase: "error", error: { code: "checksum", retry: "install" } }),
      ),
    ).toBe(false);
  });
});
