import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ParserError, parseListingPage } from "../lib/parser";

const PAGE = "https://bobr.by/job/vacancy/";
const now = new Date(2026, 11, 9, 18, 0);

const fixture = (name: string) =>
  readFileSync(join(process.cwd(), "tests", "fixtures", name), "utf8");

const ONE_CARD =
  '<div class="obn__item" rec_id="15_500" data-vip="0">' +
  '<a class="obn__item-title" href="/job/vacancy/500">Водитель</a>' +
  '<div class="obn__item-info-desc">Текст объявления</div>' +
  '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
  "</div>";

const page1 = () => parseListingPage(fixture("page-1.html"), PAGE, now);
const page2 = () => parseListingPage(fixture("page-2.html"), PAGE, now);

describe("parseListingPage", () => {
  it("reads the totals and 49 cards of page 1", () => {
    const page = page1();
    expect(page.totalCount).toBe(939);
    expect(page.lastPage).toBe(19);
    expect(page.cards).toHaveLength(49);
  });

  it("reads the totals and 50 cards of page 2", () => {
    const page = page2();
    expect(page.totalCount).toBe(939);
    expect(page.lastPage).toBe(19);
    expect(page.cards).toHaveLength(50);
  });

  it("never turns the promo banner into a vacancy", () => {
    const html = fixture("page-1.html");
    expect(html).toContain('rec_id="15_3989739"');
    expect(page1().cards.some((card) => card.externalId === "3989739")).toBe(false);
  });

  it("does not count the side-bar advertising rec_id", () => {
    expect(page1().cards.filter((card) => card.externalId === "3874568")).toHaveLength(1);
    expect(page2().cards.some((card) => card.externalId === "3874568")).toBe(false);
  });

  it("gives every card a title, an absolute link, a text and a date", () => {
    for (const page of [page1(), page2()]) {
      for (const card of page.cards) {
        expect(card.title.length).toBeGreaterThan(0);
        expect(card.url.startsWith("https://bobr.by/job/vacancy/")).toBe(true);
        expect(card.descriptionText.length).toBeGreaterThan(0);
        expect(Number.isNaN(Date.parse(card.publishedAt))).toBe(false);
      }
    }
  });

  it("finds 99 distinct ids across the two pages", () => {
    const ids = new Set([...page1().cards, ...page2().cards].map((card) => card.externalId));
    expect(ids.size).toBe(99);
  });

  it("fails when the answer holds no cards at all", () => {
    expect(() =>
      parseListingPage("<html><body>Сервис недоступен</body></html>", PAGE, now),
    ).toThrow(ParserError);
  });

  it("fails when the total counter is missing", () => {
    expect(() =>
      parseListingPage(`<div class="page_listing_container">${ONE_CARD}</div>`, PAGE, now),
    ).toThrow(ParserError);
  });

  it("returns one page when the pager is absent", () => {
    const page = parseListingPage(
      `<span class="page_listing_counter">1</span><div class="page_listing_container">${ONE_CARD}</div>`,
      PAGE,
      now,
    );
    expect(page.lastPage).toBe(1);
    expect(page.cards).toHaveLength(1);
  });

  it("names the missing cards first on a stub answer", () => {
    expect(() =>
      parseListingPage("<html><body>Сервис недоступен</body></html>", PAGE, now),
    ).toThrow(/no vacancy cards found/);
  });

  it("fails when the container is empty although the counter is present", () => {
    expect(() =>
      parseListingPage(
        '<span class="page_listing_counter">939</span><div class="page_listing_container"></div>',
        PAGE,
        now,
      ),
    ).toThrow(/no vacancy cards found/);
  });
});
