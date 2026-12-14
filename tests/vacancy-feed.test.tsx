import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { VacancyFeed } from "../app/_components/vacancy-feed";
import { EMPTY_TAG_FILTER } from "../lib/tag-filter";
import type { VacancySummary } from "../lib/repository";

const NOW = new Date("2026-12-09T16:00:00.000Z");

function vacancy(overrides: Partial<VacancySummary> = {}): VacancySummary {
  return {
    id: 1,
    externalId: "15_1",
    url: "https://bobr.by/job/vacancy/1",
    title: "Продавец",
    company: "ООО Тест",
    salaryRaw: "1000 BYN",
    publishedAt: "2026-12-09T15:45:00.000Z",
    publishedRaw: "9 декабря 18:45",
    city: "Бобруйск",
    contactName: "Иван",
    descriptionText: "Работа в магазине у дома.",
    isVip: false,
    isNew: false,
    status: "none",
    note: null,
    removedAt: null,
    unp: "100000000",
    hiddenByEmployer: false,
    employerListings: 1,
    contacts: [],
    tags: [],
    ...overrides,
  };
}

function page(total: number, rows: number, query: string | null = null): string {
  return renderToStaticMarkup(
    <VacancyFeed
      initialItems={Array.from({ length: rows }, (_, index) => vacancy({ id: index + 1 }))}
      initialTotal={total}
      tab="all"
      query={query}
      filter={EMPTY_TAG_FILTER}
      now={NOW}
    />,
  );
}

describe("VacancyFeed", () => {
  it("renders the rows the server sent and offers the next page without JavaScript", () => {
    const html = page(3, 2);
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html).toContain('href="/?tab=all&amp;shown=62#card-2"');
    expect(html).toContain("Показать ещё 60");
  });

  it("offers no further page when the tab fits in one", () => {
    const html = page(2, 2);
    expect(html).not.toContain("shown=62");
    expect(html).not.toContain("Показать ещё");
  });
});

it("keeps the search word in the link that pages the list without JavaScript", () => {
  const html = page(3, 2, "грузчик");
  expect(html).toContain(
    'href="/?tab=all&amp;q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA&amp;shown=62#card-2"',
  );
});

it("leaves the address alone when nothing is searched", () => {
  expect(page(3, 2)).toContain('href="/?tab=all&amp;shown=62#card-2"');
});

it("labels every card with its id, the handle the gestures find a card by", () => {
  const html = page(3, 2);
  expect(html).toContain('data-vacancy-id="1"');
  expect(html).toContain('data-vacancy-id="2"');
});

it("shows no bulk bar until a card is picked", () => {
  expect(page(3, 2)).not.toContain("bulk-bar");
});
