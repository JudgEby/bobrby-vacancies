import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { VacancyCard } from "../app/_components/vacancy-card";
import type { VacancyContactRow, VacancySummary, VacancyTab } from "../lib/repository";
import { UNTAGGED_TAG_FILTER } from "../lib/tag-filter";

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
    tags: [],
    ...overrides,
  };
}

function render(overrides: Partial<VacancySummary> = {}, tab?: VacancyTab): string {
  return renderToStaticMarkup(<VacancyCard vacancy={vacancy(overrides)} now={NOW} tab={tab} />);
}

describe("VacancyCard", () => {
  it("carries an address the no-JavaScript pager can jump to", () => {
    expect(render()).toContain('id="card-1"');
  });

  it("opens the vacancy's own page and offers the original listing beside it", () => {
    const html = render();
    expect(html).toContain('<a href="/vacancy/1">');
    expect(html).toContain("Продавец");
    expect(html).toContain('href="https://bobr.by/job/vacancy/1"');
    expect(html).toContain("на сайте");
    expect(html).toContain("9 декабря, 18:45");
    expect(html).toContain("ООО Тест");
  });

  it("remembers the tab it was opened from, so «назад» lands on it", () => {
    expect(render({}, "favorite")).toContain('href="/vacancy/1?from=favorite"');
    expect(render({}, "all")).toContain('href="/vacancy/1?from=all"');
    expect(render({}, "unmarked")).toContain('href="/vacancy/1"');
    expect(render()).toContain('href="/vacancy/1"');
  });

  it("escapes a doubtful e-mail into a usable mailto address", () => {
    const html = render({
      contacts: [contact({ kind: "email", value: "hr @example.by", valueRaw: "hr @example.by" })],
    });
    expect(html).toContain('href="mailto:hr%20@example.by"');
  });

  it("renders no contacts block when there is neither a contact nor a UNP", () => {
    const html = render({ unp: null });
    expect(html).not.toContain("card-contacts");
    expect(html).not.toContain("распознано автоматически");
  });

  it("shows the employer's UNP as the last contact with its own copy button", () => {
    const html = render({
      unp: "790795900",
      contacts: [contact({ id: 1, value: "+375291111111" })],
    });
    expect(html).toContain("УНП");
    expect(html).toContain('aria-label="Скопировать УНП: 790795900"');
    expect(html.match(/class="copy-button"/g)).toHaveLength(2);
    expect(html.indexOf("790795900")).toBeGreaterThan(html.indexOf("+375291111111"));
    expect(html).toContain("распознано автоматически");
    expect(html).not.toContain('href="tel:790795900"');
    expect(html).not.toContain('href="mailto:790795900"');
  });

  it("shows a UNP-only contacts block without the recognition caption", () => {
    const html = render({ unp: "790795900", contacts: [] });
    expect(html).toContain("card-contacts");
    expect(html).toContain("790795900");
    expect(html).toContain('aria-label="Скопировать УНП: 790795900"');
    expect(html).not.toContain("распознано автоматически");
  });

  it("treats an empty UNP as absent", () => {
    const html = render({ unp: "", contacts: [] });
    expect(html).not.toContain("card-contacts");
    expect(html).not.toContain("УНП");
  });

  it("gives every contact its own copy button", () => {
    const html = render({
      unp: null,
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

  it("renders the status actions and the employer action", () => {
    const html = render();
    expect(html).toContain("В избранное");
    expect(html).toContain("Ответил");
    expect(html).toContain("Не интересно");
    expect(html).toContain("Скрыть работодателя (1)");
  });

  it("marks the current status as pressed and shows it as a badge", () => {
    const html = render({ status: "favorite" });
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("в избранном");
  });

  it("offers «Вернуть» instead of «Не интересно» for a hidden vacancy", () => {
    const html = render({ status: "hidden" });
    expect(html).toContain("Вернуть");
    expect(html).not.toContain("Не интересно");
  });

  it("offers «Вернуть работодателя» for a vacancy hidden through its employer", () => {
    const html = render({ hiddenByEmployer: true, employerListings: 0 });
    expect(html).toContain("Вернуть работодателя");
    expect(html).not.toContain("Скрыть работодателя");
  });

  it("renders no employer action for a vacancy without UNP", () => {
    const html = render({ unp: null, employerListings: 0 });
    expect(html).not.toContain("Скрыть работодателя");
    expect(html).not.toContain("Вернуть работодателя");
  });

  it("keeps the note in its own block, away from the status buttons", () => {
    const html = render({ note: "обещали перезвонить" });
    expect(html).toContain("обещали перезвонить");
    expect(html).toContain(">Изменить<");
    expect(html).not.toContain(">Заметка<");
    expect(html).not.toContain("Изменить заметку");
  });

  it("shows the note block before the description, closed until a press", () => {
    const html = render({ note: "обещали перезвонить" });
    expect(html.indexOf('class="card-note"')).toBeLessThan(html.indexOf("card-text"));
    expect(html).not.toContain("<textarea");
  });

  it("offers to add a note when the owner has not written one", () => {
    const html = render();
    expect(html).toContain("добавить заметку");
    expect(html).not.toContain("<textarea");
  });

  it("renders the «ответил» badge on the card", () => {
    expect(render({ status: "responded" })).toContain("ответил");
  });

  it("frames an archived card and says since when it is gone", () => {
    const html = render({ removedAt: "2026-12-04T10:00:00.000Z" });
    expect(html).toContain('class="card is-archived"');
    expect(html).toContain("снято с сайта 4 декабря · 5 дней назад");
  });

  it("leaves a live card unframed and without the archive badge", () => {
    const html = render();
    expect(html).not.toContain("is-archived");
    expect(html).not.toContain("снято с сайта");
  });

  it("tells the actions which tab the card is on, so a leaving card can fade", () => {
    expect(render({}, "all")).toContain('data-tab="all"');
    expect(render({}, "favorite")).toContain('data-tab="favorite"');
    expect(render()).not.toContain("data-tab=");
  });
});

describe("VacancyCard search link", () => {
  it("carries the search into the detail link", () => {
    const html = renderToStaticMarkup(
      <VacancyCard vacancy={vacancy()} now={NOW} tab="all" query="грузчик" />,
    );
    expect(html).toContain(
      'href="/vacancy/1?from=all&amp;q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA"',
    );
  });

  it("writes only the search on the default tab", () => {
    const html = renderToStaticMarkup(
      <VacancyCard vacancy={vacancy()} now={NOW} tab="unmarked" query="грузчик" />,
    );
    expect(html).toContain('href="/vacancy/1?q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA"');
  });

  it("carries the untagged filter into the detail link", () => {
    const html = renderToStaticMarkup(
      <VacancyCard vacancy={vacancy()} now={NOW} tab="all" filter={UNTAGGED_TAG_FILTER} />,
    );
    expect(html).toContain('href="/vacancy/1?from=all&amp;tagsMode=untagged"');
  });
});

describe("VacancyCard selection", () => {
  it("offers a large checkbox that names the vacancy for a screen reader", () => {
    const html = render();
    expect(html).toContain('class="card-select"');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("Выбрать вакансию: Продавец");
    expect(html).toContain('data-vacancy-id="1"');
  });

  it("draws the checkbox unchecked and the card plain by default", () => {
    const html = render();
    expect(html).not.toContain("is-selected");
    expect(html).not.toContain("checked");
  });

  it("marks a picked card as selected", () => {
    const html = renderToStaticMarkup(
      <VacancyCard vacancy={vacancy()} now={NOW} selected onToggleSelect={() => {}} />,
    );
    expect(html).toContain("is-selected");
    expect(html).toContain("checked");
  });

  it("keeps the archive frame and the selection frame together", () => {
    const html = renderToStaticMarkup(
      <VacancyCard
        vacancy={vacancy({ removedAt: "2026-12-05T10:00:00.000Z" })}
        now={NOW}
        selected
        onToggleSelect={() => {}}
      />,
    );
    expect(html).toContain("is-archived");
    expect(html).toContain("is-selected");
  });
});
