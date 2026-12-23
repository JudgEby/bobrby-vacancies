import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SearchBox } from "../app/_components/search-box";
import { Sidebar } from "../app/_components/sidebar";
import { EMPTY_TAG_FILTER } from "../lib/tag-filter";
import { makeRuntime, withRuntime } from "./helpers/runtime";

const NOW = new Date("2026-12-10T12:00:00.000Z");

const SIDEBAR = {
  total: 3,
  sync: {
    autoSyncEnabled: true,
    autoSyncDue: false,
    current: null,
    last: null,
    lastCompleted: null,
  },
  textScalePercent: 100,
  theme: "light" as const,
  serverNow: NOW.toISOString(),
  tags: [],
};

describe("shared islands read navigation from the runtime", () => {
  it("shows the sidebar brand as plain text on the list and a link elsewhere", () => {
    const onList = renderToStaticMarkup(
      <Sidebar {...SIDEBAR} />,
    );
    expect(onList).toContain('<span class="sidebar-title">Вакансии Бобруйска</span>');
    expect(onList).not.toContain('class="sidebar-title" href');

    const elsewhere = renderToStaticMarkup(
      withRuntime(<Sidebar {...SIDEBAR} />, { pathname: "/about" }) as never,
    );
    expect(elsewhere).toContain('href="/"');
    expect(elsewhere).not.toContain('<span class="sidebar-title">');
  });

  it("renders the search box with search params from the runtime without a Next router", () => {
    const html = renderToStaticMarkup(
      withRuntime(
        <SearchBox initialQuery="" tab="all" filter={EMPTY_TAG_FILTER} />,
        { pathname: "/", searchParams: new URLSearchParams("q=грузчик"), href: (path) => `#${path}` },
      ) as never,
    );
    expect(html).toContain('class="search-bar"');
    expect(html).toContain('href="#/?tab=all"');
  });

  it("lets the default runtime render the sidebar without a provider", () => {
    expect(renderToStaticMarkup(<Sidebar {...SIDEBAR} />)).toContain("Вакансии Бобруйска");
  });
});

it("makeRuntime keeps the default client when only navigation is overridden", () => {
  expect(makeRuntime({ pathname: "/about" }).pathname).toBe("/about");
});
