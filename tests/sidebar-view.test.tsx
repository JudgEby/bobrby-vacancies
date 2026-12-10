import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { Sidebar } from "../app/_components/sidebar";

const NOW = new Date("2026-12-10T12:00:00.000Z");

type Props = Parameters<typeof Sidebar>[0];

function render(overrides: Partial<Props> = {}): string {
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
      serverNow={NOW.toISOString()}
      {...overrides}
    />,
  );
}

/** The attributes of the element that carries `className`, in any attribute order. */
function openingTag(markup: string, className: string): string {
  for (const match of markup.matchAll(/<[a-z]+([^>]*)>/g)) {
    const attributes = match[1];
    const classes = attributes.match(/class="([^"]*)"/);
    if (classes !== null && classes[1].split(" ").includes(className)) return attributes;
  }
  throw new Error(`no element with class ${className}`);
}

describe("Sidebar", () => {
  it("always shows the name and the live count", () => {
    const html = render();

    expect(html).toMatch(/<a[^>]*class="sidebar-brand"[^>]*href="\/"|<a[^>]*href="\/"[^>]*class="sidebar-brand"/);
    expect(html).toContain("Вакансии Бобруйска");
    expect(html).toContain("локальный трекер · 880 вакансий в базе");
  });

  it("opens on the main view: the crawl block and the settings button", () => {
    const html = render();

    expect(openingTag(html, "sidebar-main")).not.toContain("hidden");
    expect(openingTag(html, "sidebar-settings-view")).toContain("hidden");
    expect(html).toContain("Обновить");
    expect(html).toMatch(/<button[^>]*class="sidebar-settings"[^>]*>Настройки<\/button>/);
  });

  it("hides the settings view until the button is pressed", () => {
    const html = render();

    const settings = html.slice(html.indexOf("sidebar-settings-view"));
    expect(settings).toContain("← Назад");
    expect(settings).toContain("Настройки");
  });

  it("draws the saved text size in the settings view", () => {
    const html = render({ textScalePercent: 130 });

    expect(html).toContain("Размер текста");
    expect(html).toMatch(/value="130"/);
    expect(html).toContain("130 %");
  });

  it("follows a crawl in progress wherever the count says it is", () => {
    const html = render({
      sync: {
        autoSyncEnabled: true,
        autoSyncDue: false,
        current: {
          id: 7,
          pid: 99,
          startedAt: NOW.toISOString(),
          heartbeatAt: NOW.toISOString(),
          finishedAt: null,
          status: "running",
          pagesTotal: 20,
          pagesDone: 5,
          found: 300,
          inserted: 300,
          updated: 0,
          archived: 0,
          ocrDone: 0,
          ocrTotal: 0,
          error: null,
        },
        last: null,
        lastCompleted: null,
      },
    });

    expect(html).toContain("Собираем: 5 из 20 страниц");
  });
});
