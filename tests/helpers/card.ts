import type { VacancyCard } from "../../lib/types";

/** A complete, valid card; each test overrides only the fields it cares about. */
export function makeCard(overrides: Partial<VacancyCard> = {}): VacancyCard {
  const base: VacancyCard = {
    externalId: "15_1000001",
    url: "https://bobr.by/job/vacancy/1000001.html",
    title: "Продавец",
    descriptionHtml: "<p>Работа в магазине у дома.</p>",
    descriptionText: "Работа в магазине у дома.",
    salaryRaw: "1000 BYN",
    contactName: "Иван",
    company: "ООО Тест",
    companyUrl: "https://bobr.by/company/100000000",
    unp: "100000000",
    city: "Бобруйск",
    publishedRaw: "9 декабря 15:26",
    publishedAt: "2026-12-09T12:26:00.000Z",
    isVip: false,
    contacts: [],
  };
  return { ...base, ...overrides };
}

/** Two phone images with distinct payloads, the shape `parseCard` produces. */
export const twoPhones = [
  { kind: "phone" as const, operator: "velcom", src: "data: image/png;base64,AAA", base64: "AAA" },
  { kind: "phone" as const, operator: "mts", src: "data: image/png;base64,BBB", base64: "BBB" },
];
