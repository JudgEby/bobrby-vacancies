import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { UpdateCheckButton, UpdateFooterButton, UpdateProvider } from "../app/_components/update-control";
import { UpdateDialog } from "../app/_components/update-dialog";
import { initialUpdateState, type UpdateState } from "../lib/update-types";

function state(overrides: Partial<UpdateState> = {}): UpdateState {
  return { ...initialUpdateState("1.0.0"), ...overrides };
}

function render(open: boolean, overrides: Partial<UpdateState> = {}): string {
  return renderToStaticMarkup(
    <UpdateDialog
      open={open}
      state={state(overrides)}
      onInstall={() => {}}
      onRetryCheck={() => {}}
      onCancelDownload={() => {}}
      onClose={() => {}}
    />,
  );
}

describe("UpdateDialog", () => {
  it("shows the offer with versions, notes and both buttons", () => {
    const html = render(true, {
      phase: "available",
      latestVersion: "1.2.0",
      notes: "Что нового:\n- быстрее сбор",
    });
    expect(html).toContain("<dialog");
    expect(html).not.toContain("<dialog open");
    expect(html).toContain("Доступно обновление 1.2.0");
    expect(html).toContain("Сейчас установлена версия 1.0.0. Новая версия — 1.2.0.");
    expect(html).toContain("Что нового:");
    expect(html).toContain("Обновить сейчас");
    expect(html).toContain("Позже");
    expect(html).toContain("update-dialog-notes");
  });

  it("shows download progress and only the cancel-download button", () => {
    const html = render(true, {
      phase: "downloading",
      latestVersion: "1.2.0",
      receivedBytes: 1024 * 1024,
      totalBytes: 4 * 1024 * 1024,
    });
    expect(html).toContain("<progress");
    expect(html).toContain("1,0 из 4,0 МБ");
    expect(html).toContain("Отменить загрузку");
    expect(html).not.toContain("Обновить сейчас");
  });

  it("shows the preparing step with only the cancel button", () => {
    const html = render(true, {
      phase: "preparing",
      latestVersion: "1.2.0",
      receivedBytes: 4096,
      totalBytes: 4096,
    });
    expect(html).toContain("Подготовка обновления");
    expect(html).toContain("Распаковываем");
    expect(html).toContain("Отменить подготовку");
    expect(html).not.toContain("Обновить сейчас");
    expect(html).not.toContain("<progress");
  });

  it("shows no buttons while the update is installing", () => {
    const html = render(true, { phase: "installing", latestVersion: "1.2.0" });
    expect(html).toContain("Установка обновления");
    expect(html).not.toContain("undo-dialog-actions");
    expect(html).not.toContain("<button");
  });

  it("shows the plain explanation and a retry button on an error", () => {
    const check = render(true, {
      phase: "error",
      error: { code: "network", retry: "check" },
    });
    expect(check).toContain("Не удалось проверить обновления");
    expect(check).toContain("Проверить снова");
    expect(check).toContain("Закрыть");

    const install = render(true, {
      phase: "error",
      latestVersion: "1.2.0",
      error: { code: "crawl-running", retry: "install" },
    });
    expect(install).toContain("Идёт сбор вакансий");
    expect(install).toContain("Дождитесь его окончания");
    expect(install).toContain("Повторить");
  });

  it("gives each dialog its own heading id", () => {
    const html = renderToStaticMarkup(
      <div>
        <UpdateDialog open={false} state={state()} onInstall={() => {}} onRetryCheck={() => {}} onCancelDownload={() => {}} onClose={() => {}} />
        <UpdateDialog open={false} state={state()} onInstall={() => {}} onRetryCheck={() => {}} onCancelDownload={() => {}} onClose={() => {}} />
      </div>,
    );
    const ids = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map((match) => match[1]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });
});

describe("update buttons without the desktop bridge", () => {
  it("render nothing in a plain browser or server render", () => {
    const html = renderToStaticMarkup(
      <UpdateProvider>
        <UpdateFooterButton />
        <UpdateCheckButton />
      </UpdateProvider>,
    );
    expect(html).toBe("");
  });
});
