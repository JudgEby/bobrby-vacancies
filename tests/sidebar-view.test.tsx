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
      tags={[]}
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

    expect(html).toMatch(/<a[^>]*class="sidebar-title"[^>]*href="\/"|<a[^>]*href="\/"[^>]*class="sidebar-title"/);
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

  it("names the brand link after the title only", () => {
    const html = render();

    const brandStart = html.indexOf('class="sidebar-brand"');
    const linkEnd = html.indexOf("</a>", brandStart);
    const link = html.slice(brandStart, linkEnd);
    expect(link).toContain("Вакансии Бобруйска");
    expect(link).not.toContain("локальный трекер");
  });

  it("points the settings button at the settings view, not a toggle it cannot show", () => {
    const html = render();

    expect(html).toContain('aria-controls="sidebar-settings-view"');
    expect(html).toContain('id="sidebar-settings-view"');
    expect(html).not.toContain("aria-expanded");
  });

  it("draws the saved text size in the settings view", () => {
    const html = render({ textScalePercent: 130 });

    expect(html).toContain("Размер текста");
    expect(html).toMatch(/value="130"/);
    expect(html).toContain("130 %");
  });

  it("shows the program version without any link", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "9.9.9";

    const html = render();

    expect(html).toContain("Версия 9.9.9");
    expect(html).not.toContain("https://");
    delete process.env.NEXT_PUBLIC_APP_VERSION;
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

describe("Sidebar settings with tags", () => {
  const dictionary = [{ id: 3, name: "Доставка", color: "green", count: 12 }];

  it("puts the tag dictionary on the main view, under the crawl block", () => {
    const html = render({ tags: dictionary });

    const tagsAt = html.indexOf('aria-label="Тэги"');
    expect(tagsAt).toBeGreaterThan(html.indexOf('class="sync-panel"'));
    expect(tagsAt).toBeLessThan(html.indexOf('class="sidebar-settings"'));
    expect(html).toContain("Доставка");
    expect(html).toContain("Новый тэг");
  });

  it("keeps the settings view to the text size and the version", () => {
    const html = render({ tags: dictionary });

    const settings = html.slice(html.indexOf('id="sidebar-settings-view"'));
    expect(settings).not.toContain('aria-label="Тэги"');
    expect(settings).toContain("Размер текста");
    expect(settings).toContain("Версия");
  });
});
