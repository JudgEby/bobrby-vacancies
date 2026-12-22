import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { VacancyCard } from "../app/_components/vacancy-card";
import { VacancyDetail } from "../app/_components/vacancy-detail";
import type { AndroidActions } from "../lib/android-actions";
import type { DetailPageContact } from "../lib/detail-page";
import type {
  VacancyContactRow,
  VacancyDetail as VacancyDetailRow,
  VacancySummary,
} from "../lib/repository";
import type { AppRuntime } from "../app/_ui/runtime";
import { withRuntime } from "./helpers/runtime";

const NOW = new Date("2026-12-09T16:00:00.000Z");

const ACTIONS: AndroidActions = {
  dial: async () => {},
  share: async () => {},
};

function contact(overrides: Partial<VacancyContactRow> = {}): VacancyContactRow {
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
    unp: null,
    hiddenByEmployer: false,
    employerListings: 0,
    contacts: [
      contact({ id: 1 }),
      contact({ id: 2, kind: "email", value: "hr@example.by", valueRaw: "hr@example.by" }),
    ],
    tags: [],
    ...overrides,
  };
}

function detailVacancy(overrides: Partial<VacancyDetailRow> = {}): VacancyDetailRow {
  return {
    ...vacancy(overrides),
    descriptionHtml: "<p>Работа в магазине у дома.</p>",
    companyUrl: null,
    firstSeenAt: "2026-12-01T00:00:00.000Z",
    lastSeenAt: "2026-12-09T00:00:00.000Z",
  };
}

function detailContacts(): DetailPageContact[] {
  return [
    { ...contact({ id: 1 }), imageUrl: null },
    {
      ...contact({
        id: 2,
        kind: "email",
        value: "hr@example.by",
        valueRaw: "hr@example.by",
      }),
      imageUrl: null,
    },
  ];
}

function renderCard(runtime: Partial<AppRuntime> | null): string {
  const ui = <VacancyCard vacancy={vacancy()} now={NOW} />;
  return renderToStaticMarkup(runtime === null ? ui : (withRuntime(ui, runtime) as never));
}

function renderDetail(runtime: Partial<AppRuntime> | null): string {
  const ui = (
    <VacancyDetail
      vacancy={detailVacancy()}
      contacts={detailContacts()}
      now={NOW}
      backHref="/"
    />
  );
  return renderToStaticMarkup(runtime === null ? ui : (withRuntime(ui, runtime) as never));
}

describe("Android call and share buttons", () => {
  it("draws no call or share button without Android actions", () => {
    for (const html of [renderCard(null), renderDetail(null)]) {
      expect(html).not.toContain("contact-call");
      expect(html).not.toContain("share-button");
      expect(html).not.toContain("Позвонить");
      expect(html).not.toContain("Поделиться");
    }
  });

  it("gives every phone a call button and leaves e-mail contacts without one", () => {
    for (const html of [renderCard({ actions: ACTIONS }), renderDetail({ actions: ACTIONS })]) {
      expect(html.match(/class="contact-call"/g)).toHaveLength(1);
      expect(html).toContain('aria-label="Позвонить: +375291111111"');
      expect(html).toContain('class="contact-call"');
      expect(html).toContain("позвонить");
      expect(html).not.toContain("Позвонить: hr@example.by");
    }
  });

  it("puts a share button on the card and on the detail page", () => {
    for (const html of [renderCard({ actions: ACTIONS }), renderDetail({ actions: ACTIONS })]) {
      expect(html.match(/class="share-button"/g)).toHaveLength(1);
      expect(html).toContain('aria-label="Поделиться вакансией"');
    }
  });
});
