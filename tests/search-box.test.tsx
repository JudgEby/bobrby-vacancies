import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

import { SearchBox } from "../app/_components/search-box";
import type { VacancyTab } from "../lib/repository";
import { EMPTY_TAG_FILTER, UNTAGGED_TAG_FILTER } from "../lib/tag-filter";

function render(
  initialQuery = "",
  tab: VacancyTab = "unmarked",
  filter = EMPTY_TAG_FILTER,
): string {
  return renderToStaticMarkup(
    <SearchBox initialQuery={initialQuery} tab={tab} filter={filter} />,
  );
}

describe("SearchBox", () => {
  it("renders a named search field with the current query", () => {
    const html = render("грузчик");
    expect(html).toMatch(/<input[^>]*type="search"/);
    expect(html).toMatch(/name="q"/);
    expect(html).toMatch(/value="грузчик"/);
    expect(html).toContain('aria-label="Поиск по вакансиям"');
  });

  it("carries the open tab in a hidden field", () => {
    expect(render("", "responded")).toMatch(/name="tab"[^>]*value="responded"/);
  });

  it("omits the hidden tab on the default tab", () => {
    expect(render("", "unmarked")).not.toContain('name="tab"');
  });

  it("offers a clear button that empties the field without JavaScript too", () => {
    const html = render("грузчик", "responded");
    expect(html).toContain('class="search-reset"');
    expect(html).toContain('aria-label="Очистить поиск"');
    expect(html).toMatch(/<a[^>]*class="search-reset"[^>]*href="\/\?tab=responded"/);
  });

  it("points the clear button at the bare list of the open tab", () => {
    expect(render("грузчик")).toMatch(/<a[^>]*class="search-reset"[^>]*href="\/"/);
    expect(render("грузчик", "hidden")).toMatch(
      /<a[^>]*class="search-reset"[^>]*href="\/\?tab=hidden"/,
    );
  });

  it("works without JavaScript as a plain GET form", () => {
    const html = render();
    expect(html).toMatch(/<form[^>]*action="\/"/);
    expect(html).toMatch(/<form[^>]*method="get"/);
    expect(html).toContain('role="search"');
  });

  it("carries the untagged filter as a hidden field without a tags field", () => {
    const html = render("", "all", UNTAGGED_TAG_FILTER);
    expect(html).toMatch(/name="tagsMode"[^>]*value="untagged"/);
    expect(html).not.toMatch(/name="tags"/);
  });
});
