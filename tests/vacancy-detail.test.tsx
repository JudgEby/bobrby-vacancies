import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { VacancyDetail } from "../app/_components/vacancy-detail";
import type { DetailPageContact } from "../lib/detail-page";
import type { VacancyDetail as VacancyDetailRow } from "../lib/repository";

const NOW = new Date("2026-12-09T16:00:00.000Z");

function contact(overrides: Partial<DetailPageContact> = {}): DetailPageContact {
  return {
    id: 1,
    kind: "phone",
    position: 0,
    operator: null,
    imageHash: "hash-1",
    value: "+375291111111",
    valueRaw: "+375291111111",
    valid: true,
    imageUrl: "data:image/png;base64,AAAA",
    ...overrides,
  };
}

function vacancy(overrides: Partial<VacancyDetailRow> = {}): VacancyDetailRow {
  return {
    id: 1,
    externalId: "15_1",
    url: "https://bobr.by/job/vacancy/1",
    title: "Продавец",
    company: "ООО Тест",
    companyUrl: "https://bobr.by/company/100000000",
    salaryRaw: "1000 BYN",
    publishedAt: "2026-12-09T15:45:00.000Z",
    publishedRaw: "9 декабря 18:45",
    city: "Бобруйск",
    contactName: "Иван",
    descriptionText: "Первая строка.\nВторая строка.",
    descriptionHtml: "<p>Первая строка.</p><p>Вторая строка.</p>",
    isVip: false,
    isNew: false,
    status: "none",
    note: null,
    removedAt: null,
    unp: "100000000",
    hiddenByEmployer: false,
    employerListings: 1,
    firstSeenAt: "2026-12-01T00:00:00.000Z",
    lastSeenAt: "2026-12-09T00:00:00.000Z",
    contacts: [],
    tags: [],
    ...overrides,
  };
}

function render(
  overrides: Partial<VacancyDetailRow> = {},
  contacts: DetailPageContact[] = [],
  backHref = "/",
): string {
  return renderToStaticMarkup(
    <VacancyDetail vacancy={vacancy(overrides)} contacts={contacts} now={NOW} backHref={backHref} />,
  );
}

describe("VacancyDetail", () => {
  it("shows the title as a link to the site and every field of the card", () => {
    const html = render();
    expect(html).toContain('href="https://bobr.by/job/vacancy/1"');
    expect(html).toContain("Продавец");
    expect(html).toContain('href="https://bobr.by/company/100000000"');
    expect(html).toContain("ООО Тест");
    expect(html).toContain("1000 BYN");
    expect(html).toContain("Бобруйск");
    expect(html).toContain("9 декабря, 18:45");
    expect(html).toContain("Иван");
  });

  it("shows the whole description as paragraphs and never clamps it", () => {
    const html = render({ descriptionText: "Первая строка.\nВторая строка." });
    expect(html).toContain("Первая строка.");
    expect(html).toContain("Вторая строка.");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("показать полностью");
  });

  it("renders nothing for an empty description", () => {
    expect(render({ descriptionText: "  " })).not.toContain("detail-description");
  });

  it("shows each contact with its picture, its link and its copy button", () => {
    const html = render({ unp: null }, [
      contact({ id: 1, value: "+375291111111" }),
      contact({
        id: 2,
        kind: "email",
        value: "hr@example.by",
        valueRaw: "hr@example.by",
        imageUrl: null,
      }),
    ]);
    expect(html).toContain('href="tel:+375291111111"');
    expect(html).toContain('href="mailto:hr@example.by"');
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain('alt="телефон"');
    expect(html.match(/class="copy-button"/g)).toHaveLength(2);
    expect(html).toContain("распознано автоматически");
  });

  it("does not promise a picture when no contact has one", () => {
    const html = render({}, [contact({ imageUrl: null })]);
    expect(html).toContain("распознано автоматически");
    expect(html).not.toContain("показана картинка");
  });

  it("escapes a doubtful e-mail into a usable mailto address", () => {
    const html = render({}, [
      contact({ kind: "email", value: "hr @example.by", valueRaw: "hr @example.by", valid: false }),
    ]);
    expect(html).toContain('href="mailto:hr%20@example.by"');
  });

  it("shows no image element for a contact without stored bytes", () => {
    const html = render({}, [contact({ imageUrl: null })]);
    expect(html).toContain("+375291111111");
    expect(html).not.toContain("<img");
  });

  it("marks an approximate contact", () => {
    const html = render({}, [contact({ value: null, valueRaw: "+37529l11111", valid: false })]);
    expect(html).toContain("+37529l11111");
    expect(html).toContain("распознано приблизительно");
  });

  it("renders no contacts block when there are none", () => {
    const html = render({ unp: null }, []);
    expect(html).not.toContain("распознано автоматически");
    expect(html).not.toContain("detail-contacts");
  });

  it("shows the employer's UNP as the last contact with its own copy button", () => {
    const html = render({ unp: "790795900" }, [contact({ id: 1, value: "+375291111111" })]);
    expect(html).toContain("УНП");
    expect(html).toContain('aria-label="Скопировать УНП: 790795900"');
    expect(html.match(/class="copy-button"/g)).toHaveLength(2);
    expect(html.indexOf("790795900")).toBeGreaterThan(html.indexOf("+375291111111"));
    expect(html).toContain("распознано автоматически");
  });

  it("shows a UNP-only contacts block without a caption or a picture", () => {
    const html = render({ unp: "790795900" }, []);
    expect(html).toContain("detail-contacts");
    expect(html).toContain("790795900");
    expect(html).toContain('aria-label="Скопировать УНП: 790795900"');
    expect(html).not.toContain("распознано автоматически");
    expect(html).not.toContain("<img");
  });

  it("treats an empty UNP as absent", () => {
    const html = render({ unp: "" }, []);
    expect(html).not.toContain("detail-contacts");
    expect(html).not.toContain("УНП");
  });

  it("shows no «снято с сайта» banner for a live vacancy", () => {
    expect(render()).not.toContain("снято с сайта");
  });

  it("shows the «снято с сайта» banner with its date for an archived vacancy", () => {
    const html = render({ removedAt: "2026-12-05T10:00:00.000Z" });
    expect(html).toContain("снято с сайта");
    expect(html).toContain("5 декабря");
  });

  it("shows the saved note closed, with its own edit button", () => {
    const html = render({ note: "обещали перезвонить" });
    expect(html).toContain("обещали перезвонить");
    expect(html).toContain(">Изменить<");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("Изменить заметку");
  });

  it("places the note between the contacts and the description", () => {
    const html = render({ note: "обещали перезвонить" }, [contact()]);
    const note = html.indexOf('class="card-note"');
    expect(note).toBeGreaterThan(html.indexOf("detail-contacts"));
    expect(note).toBeLessThan(html.indexOf("detail-description"));
  });

  it("offers to add a note when the owner has not written one", () => {
    expect(render()).toContain("добавить заметку");
  });

  it("renders the company as plain text when the card carried a link but no name", () => {
    const html = render({ company: null, companyUrl: "https://bobr.by/company/100000000" });
    expect(html).not.toContain('href="https://bobr.by/company/100000000"');
    expect(html).toContain("Бобруйск");
  });

  it("links back to the list and keeps the «ответил» marker visible", () => {
    const html = render({ status: "responded" });
    expect(html).toContain('href="/"');
    expect(html).toContain("ко всем вакансиям");
    expect(html).toContain("ответил");
  });

  it("returns to the tab the card was opened from", () => {
    const html = render({}, [], "/?tab=favorite");
    expect(html).toContain('href="/?tab=favorite"');
  });
});
