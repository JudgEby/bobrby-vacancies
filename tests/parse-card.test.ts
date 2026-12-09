import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "cheerio";
import { describe, expect, it, vi } from "vitest";
import { ParserError, parseCard } from "../lib/parser";

const PAGE = "https://bobr.by/job/vacancy/";
const now = new Date(2026, 11, 9, 18, 0);

const fixture = (name: string) =>
  readFileSync(join(process.cwd(), "tests", "fixtures", name), "utf8");

function card(id: string) {
  const $ = load(fixture("page-1.html"));
  return parseCard($(`div.page_listing_container div.obn__item[rec_id="15_${id}"]`), PAGE, now);
}

function snippet(inner: string) {
  const $ = load(`<div class="page_listing_container">${inner}</div>`);
  return parseCard($("div.obn__item"), PAGE, now);
}

describe("parseCard", () => {
  it("reads every field of a VIP card", () => {
    const c = card("3848848");
    expect(c.externalId).toBe("3848848");
    expect(c.url).toBe("https://bobr.by/job/vacancy/3848848");
    expect(c.title).toBe("НА ПРОИЗВОДСТВО МЕТАЛЛОКОНСТРУКЦИЙ В БОБРУЙСКЕ");
    expect(c.city).toBe("Бобруйск");
    expect(c.unp).toBe("193147428");
    expect(c.contactName).toBe("Константин");
    expect(c.publishedRaw).toBe("9 декабря 9:51");
    expect(c.publishedAt).toBe(new Date(2026, 11, 9, 9, 51).toISOString());
    expect(c.isVip).toBe(true);
    expect(c.salaryRaw).toBeNull();
    expect(c.company).toBeNull();
    expect(c.descriptionText).not.toContain("<");
    expect(c.descriptionText.length).toBeGreaterThan(40);
  });

  it("keeps all three phone numbers of one card, with their operators", () => {
    const phones = card("4004661").contacts.filter((contact) => contact.kind === "phone");
    expect(phones.map((phone) => phone.operator)).toEqual(["velcom", "btc", "velcom"]);
    for (const phone of phones) {
      expect(phone.base64?.startsWith("iVBORw0KGgo")).toBe(true);
      expect(phone.src.startsWith("data: image/png;base64,")).toBe(true);
    }
    const emails = card("4004661").contacts.filter((contact) => contact.kind === "email");
    expect(emails).toHaveLength(1);
    expect(emails[0].operator).toBeNull();
  });

  it("reads the company and its catalogue link", () => {
    const c = card("3996343");
    expect(c.title).toBe("Менеджер по продажам");
    expect(c.company).toBe("Жесть. Производство металлоконструкций");
    expect(c.companyUrl).toBe(
      "https://bobr.by/katalog/promyshlennost/mashinostroenie-i-metalloobrabotka/15119",
    );
    expect(c.isVip).toBe(true);
  });

  it("accepts browser-saved markup: absolute links and the inited class", () => {
    const c = snippet(
      '<div class="obn__item inited" rec_id="15_123" data-vip="0">' +
        '<a class="obn__item-title inited" href="https://bobr.by/job/vacancy/123">Оператор <em>*</em></a>' +
        '<div class="obn__item-info-desc">Текст</div>' +
        '<div class="obn__item_vipcity"><span>Бобруйск</span></div>' +
        '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
        "</div>",
    );
    expect(c.url).toBe("https://bobr.by/job/vacancy/123");
    expect(c.title).toBe("Оператор");
    expect(c.city).toBe("Бобруйск");
    expect(c.isVip).toBe(false);
  });

  it("turns <br> into a line break and decodes entities in the description", () => {
    const c = snippet(
      '<div class="obn__item" rec_id="15_200">' +
        '<a class="obn__item-title" href="/job/vacancy/200">Сварщик</a>' +
        '<div class="obn__item-info-desc">ГП &quot;Центр&quot;<br>требуется сварщик</div>' +
        '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
        "</div>",
    );
    expect(c.descriptionHtml).toContain("<br>");
    expect(c.descriptionText).toBe('ГП "Центр"\nтребуется сварщик');
    expect(c.descriptionText).not.toContain("&quot;");
  });

  it("strips the label from the salary line and keeps it empty when absent", () => {
    const paid = snippet(
      '<div class="obn__item" rec_id="15_300">' +
        '<a class="obn__item-title" href="/job/vacancy/300">Водитель</a>' +
        '<div class="obn__item-info-desc">Текст</div>' +
        '<ul><li class="obn__item-contacts-price"><p>Зарплата: 1 500,00 руб.</p></li></ul>' +
        '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
        "</div>",
    );
    expect(paid.salaryRaw).toBe("1 500,00 руб.");

    const unpaid = snippet(
      '<div class="obn__item" rec_id="15_301">' +
        '<a class="obn__item-title" href="/job/vacancy/301">Водитель</a>' +
        '<div class="obn__item-info-desc">Текст</div>' +
        '<ul><li class="obn__item-contacts-price"><p></p></li></ul>' +
        '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
        "</div>",
    );
    expect(unpaid.salaryRaw).toBeNull();
  });

  it("falls back to the VIP title when the plain title anchor is empty", () => {
    const c = snippet(
      '<div class="obn__item" rec_id="15_600">' +
        '<a class="obn__item-title" href="/job/vacancy/600"></a>' +
        '<a class="obn__item_topsw_title" href="/job/vacancy/600">Электрик</a>' +
        '<div class="obn__item-info-desc">Текст</div>' +
        '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
        "</div>",
    );
    expect(c.title).toBe("Электрик");
  });

  it("wraps a broken title link into ParserError", () => {
    expect(() =>
      snippet(
        '<div class="obn__item" rec_id="15_601">' +
          '<a class="obn__item-title" href="http://[">Кривая ссылка</a>' +
          '<div class="obn__item-info-desc">Текст</div>' +
          '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
          "</div>",
      ),
    ).toThrow(ParserError);
  });

  it("refuses a link that is not an http(s) address", () => {
    expect(() =>
      snippet(
        '<div class="obn__item" rec_id="15_603">' +
          '<a class="obn__item-title" href="javascript:alert(1)">Подмена</a>' +
          '<div class="obn__item-info-desc">Текст</div>' +
          '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
          "</div>",
      ),
    ).toThrow(ParserError);
  });

  it("warns when a contact image has no src", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const c = snippet(
      '<div class="obn__item" rec_id="15_602">' +
        '<a class="obn__item-title" href="/job/vacancy/602">Водитель</a>' +
        '<div class="obn__item-info-desc">Текст</div>' +
        '<ul><li class="card-simple__phones"><div class="null-phone velcom"><img></div></li></ul>' +
        '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
        "</div>",
    );
    expect(c.contacts).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("fails when the card has no rec_id", () => {
    expect(() =>
      snippet(
        '<div class="obn__item">' +
          '<a class="obn__item-title" href="/job/vacancy/1">Без номера</a>' +
          '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
          "</div>",
      ),
    ).toThrow(ParserError);
  });

  it("fails when the card has no publication date", () => {
    expect(() =>
      snippet(
        '<div class="obn__item" rec_id="15_2">' +
          '<a class="obn__item-title" href="/job/vacancy/2">Без даты</a>' +
          '<div class="obn__item-info-desc">Текст</div>' +
          "</div>",
      ),
    ).toThrow(ParserError);
  });

  it("fails when the card has no title", () => {
    expect(() =>
      snippet(
        '<div class="obn__item" rec_id="15_3">' +
          '<div class="obn__item-info-desc">Текст</div>' +
          '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
          "</div>",
      ),
    ).toThrow(ParserError);
  });

  it("fails when the title anchor has no href", () => {
    expect(() =>
      snippet(
        '<div class="obn__item" rec_id="15_4">' +
          '<a class="obn__item-title">Без ссылки</a>' +
          '<div class="obn__item-info-desc">Текст</div>' +
          '<div class="obn__item-footer-date">9 декабря 15:26</div>' +
          "</div>",
      ),
    ).toThrow(ParserError);
  });
});
