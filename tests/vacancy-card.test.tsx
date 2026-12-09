import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { VacancyCard } from "../app/_components/vacancy-card";
import type { VacancyContactRow, VacancySummary } from "../lib/repository";

const NOW = new Date("2026-12-09T16:00:00.000Z");

function contact(overrides: Partial<VacancyContactRow>): VacancyContactRow {
  return {
    id: 1,
    kind: "phone",
    position: 0,
    operator: null,
    imageHash: "hash-1",
    value: "+375291111111",
    valueRaw: "+375291111111",
    valid: true,
    ...overrides,
  };
}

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
    ...overrides,
  };
}

function render(overrides: Partial<VacancySummary> = {}): string {
  return renderToStaticMarkup(<VacancyCard vacancy={vacancy(overrides)} now={NOW} />);
}

describe("VacancyCard", () => {
  it("shows the title as a link to the site and the formatted date", () => {
    const html = render();
    expect(html).toContain('href="https://bobr.by/job/vacancy/1"');
    expect(html).toContain("9 декабря, 18:45");
    expect(html).toContain("ООО Тест");
  });

  it("renders no contacts block at all when there are none", () => {
    expect(render()).not.toContain("распознано автоматически");
  });

  it("gives every contact its own copy button", () => {
    const html = render({
      contacts: [
        contact({ id: 1, value: "+375291111111" }),
        contact({ id: 2, value: "+375292222222" }),
        contact({ id: 3, kind: "email", value: "hr@example.by", valueRaw: "hr@example.by" }),
      ],
    });
    expect(html.match(/class="copy-button"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Скопировать телефон: +375291111111"');
    expect(html).toContain('aria-label="Скопировать почту: hr@example.by"');
    expect(html).toContain('href="tel:+375291111111"');
    expect(html).toContain('href="mailto:hr@example.by"');
  });

  it("shows an approximate contact with its raw text and the warning", () => {
    const html = render({
      contacts: [contact({ value: null, valueRaw: "+37529l11111", valid: false })],
    });
    expect(html).toContain("+37529l11111");
    expect(html).toContain("распознано приблизительно");
  });

  it("renders nothing for an empty description", () => {
    expect(render({ descriptionText: "  " })).not.toContain("card-text");
  });

  it("shows a short description whole, without a toggle", () => {
    const html = render({ descriptionText: "Короткое описание." });
    expect(html).toContain("Короткое описание.");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("is-clamped");
  });

  it("clamps a long description and offers the toggle", () => {
    const html = render({ descriptionText: "Длинный текст. ".repeat(40) });
    expect(html).toContain("<details");
    expect(html).toContain("is-clamped");
    expect(html).toContain("показать полностью");
    expect(html).toContain("свернуть");
  });

  it("marks a VIP listing and a fresh one with badges", () => {
    const html = render({ isVip: true, isNew: true });
    expect(html).toContain("VIP");
    expect(html).toContain("новое");
  });
});
