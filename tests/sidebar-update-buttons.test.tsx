import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  usePathname: () => "/",
}));

vi.mock("../app/_components/update-control", () => ({
  UpdateProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  UpdateFooterButton: () => (
    <button type="button" className="sidebar-update">
      Обновить программу
    </button>
  ),
  UpdateCheckButton: () => (
    <button type="button" className="sidebar-check-update">
      Проверить обновление
    </button>
  ),
}));

import { Sidebar } from "../app/_components/sidebar";

function render(): string {
  return renderToStaticMarkup(
    <Sidebar
      total={880}
      sync={{
        autoSyncEnabled: true,
        autoSyncDue: false,
        current: null,
        last: null,
        lastCompleted: null,
      }}
      textScalePercent={100}
      theme="light"
      serverNow="2026-12-10T12:00:00.000Z"
      tags={[]}
    />,
  );
}

describe("Sidebar update buttons", () => {
  it("puts «Обновить программу» in the footer under «Настройки»", () => {
    const html = render();

    const settingsAt = html.indexOf(">Настройки</button>");
    const updateAt = html.indexOf(">Обновить программу</button>");
    expect(settingsAt).toBeGreaterThan(-1);
    expect(updateAt).toBeGreaterThan(settingsAt);

    const footerEnd = html.indexOf("</div>", settingsAt);
    expect(updateAt).toBeLessThan(footerEnd);
  });

  it("puts «Проверить обновление» in the settings view, under the version", () => {
    const html = render();

    const settingsView = html.slice(html.indexOf('id="sidebar-settings-view"'));
    const versionAt = settingsView.indexOf("Версия");
    const checkAt = settingsView.indexOf(">Проверить обновление</button>");
    expect(checkAt).toBeGreaterThan(-1);
    expect(checkAt).toBeGreaterThan(versionAt);
  });
});
