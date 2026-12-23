import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";

import { Sidebar } from "../app/_components/sidebar";
import { withRuntime } from "./helpers/runtime";

const nav = { pathname: "/" };

const NOW = new Date("2026-12-10T12:00:00.000Z");
const SUPPORT_URL = "https://judgeby.github.io/info-static/bobrby-vacancies/";

/** The attributes of the anchor that wraps the brand title, or null when it is plain text. */
function brandLink(html: string): string | null {
  const match = html.match(/<a[^>]*class="sidebar-title"[^>]*>/);
  return match === null ? null : match[0];
}

type Props = Parameters<typeof Sidebar>[0];

beforeEach(() => {
  nav.pathname = "/";
});

function render(overrides: Partial<Props> = {}): string {
  return renderToStaticMarkup(
    withRuntime(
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
        serverNow={NOW.toISOString()}
        tags={[]}
        {...overrides}
      />,
      { pathname: nav.pathname },
    ) as never,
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

  it("on the home page the brand is plain text, not a link", () => {
    nav.pathname = "/";

    const html = render();

    expect(brandLink(html)).toBeNull();
    expect(html).toMatch(/<span[^>]*class="sidebar-title"[^>]*>Вакансии Бобруйска<\/span>/);
  });

  it("on every other page the brand links home", () => {
    nav.pathname = "/about";

    const html = render();

    const link = brandLink(html);
    expect(link).toContain('href="/"');
    expect(html).toContain('<a class="sidebar-title" href="/">Вакансии Бобруйска</a>');
  });

  it("names the brand link after the title only", () => {
    nav.pathname = "/vacancy/42";

    const html = render();

    const brandStart = html.indexOf('class="sidebar-brand"');
    const linkEnd = html.indexOf("</a>", brandStart);
    const link = html.slice(brandStart, linkEnd);
    expect(link).toContain("Вакансии Бобруйска");
    expect(link).not.toContain("локальный трекер");
  });

  it("puts the three footer rows in order, with «Настройки» last", () => {
    const html = render();

    const aboutAt = html.indexOf('>О программе</a>');
    const supportAt = html.indexOf('>Поблагодарить и связаться</a>');
    const settingsAt = html.indexOf(">Настройки</button>");
    expect(aboutAt).toBeGreaterThan(-1);
    expect(supportAt).toBeGreaterThan(aboutAt);
    expect(settingsAt).toBeGreaterThan(supportAt);

    expect(html).toMatch(/<a[^>]*href="\/about"[^>]*>О программе<\/a>/);
    expect(html).toMatch(
      new RegExp(
        `<a[^>]*href="${SUPPORT_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*target="_blank"[^>]*rel="noreferrer"[^>]*>Поблагодарить и связаться</a>`,
      ),
    );
    expect(html).toContain('title="Откроется в браузере"');
  });

  it("points the settings button at the settings view, not a toggle it cannot show", () => {
    const html = render();

    expect(html).toContain('aria-controls="sidebar-settings-view"');
    expect(html).toContain('id="sidebar-settings-view"');
    expect(html).not.toMatch(/<button[^>]*class="sidebar-settings"[^>]*aria-expanded/);
  });

  it("draws the phone bar with a drawer button tied to the sidebar panel", () => {
    const html = render();

    expect(html).toContain('class="sidebar-mobile-bar"');
    expect(html).toContain('data-drawer-open="false"');
    expect(html).toMatch(
      /<button[^>]*class="sidebar-menu"[^>]*aria-controls="sidebar-panel"[^>]*aria-expanded="false"[^>]*>Меню<\/button>/,
    );
    expect(html).toContain('id="sidebar-panel"');
    expect(html).toContain('class="sidebar-backdrop"');
    expect(html).toMatch(/<button[^>]*class="sidebar-drawer-close"[^>]*>Закрыть<\/button>/);
  });

  it("keeps the brand and «Меню» in one row of the phone bar", () => {
    const html = render();

    const barAt = html.indexOf('class="sidebar-mobile-bar"');
    const rowAt = html.indexOf('class="sidebar-mobile-row"');
    const backdropAt = html.indexOf('class="sidebar-backdrop"');
    const row = html.slice(rowAt, backdropAt);
    expect(rowAt).toBeGreaterThan(barAt);
    expect(row).toContain('class="sidebar-brand"');
    expect(row).toContain(">Меню</button>");
  });

  it("shows the crawl strip in the phone bar while a crawl runs", () => {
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

    expect(html).toContain('class="crawl-strip"');
    expect(html).toContain("Обновляю: 5 из 20 страниц · 25%");
  });

  it("draws no crawl strip when nothing runs", () => {
    const html = render();

    expect(html).not.toContain('class="crawl-strip"');
  });

  it("draws the saved text size in the settings view", () => {
    const html = render({ textScalePercent: 130 });

    expect(html).toContain("Размер текста");
    expect(html).toMatch(/value="130"/);
    expect(html).toContain("130 %");
  });

  it("draws the theme choices above the text size in the settings view", () => {
    const html = render({ theme: "cocoa" });
    const settings = html.slice(html.indexOf('id="sidebar-settings-view"'));
    expect(settings).toContain("Оформление");
    expect(settings).toContain('role="radiogroup"');
    const cocoaAt = settings.indexOf(">Какао<");
    const sizeAt = settings.indexOf("Размер текста");
    expect(cocoaAt).toBeGreaterThan(-1);
    expect(sizeAt).toBeGreaterThan(cocoaAt);
    const cocoaButton = settings.match(/<button[^>]*data-theme-option="cocoa"[^>]*>/)?.[0] ?? "";
    expect(cocoaButton).toContain('aria-checked="true"');
  });

  it("shows the program version without any link", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "9.9.9";

    const html = render();

    const start = html.indexOf('class="sidebar-version"');
    const versionLine = html.slice(start, html.indexOf("</p>", start) + 4);
    expect(versionLine).toContain("Версия 9.9.9");
    expect(versionLine).not.toContain("<a");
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
