import { describe, expect, it } from "vitest";

import { buildVacancyShareText, type ShareVacancy } from "../lib/share-text";

function vacancy(overrides: Partial<ShareVacancy> = {}): ShareVacancy {
  return {
    title: "Продавец",
    descriptionText: "Работа в магазине у дома.\nВторая строка.",
    url: "https://bobr.by/job/vacancy/1",
    contacts: [
      {
        kind: "phone",
        value: "+375291111111",
        valueRaw: "+375291111111",
        valid: true,
      },
      {
        kind: "email",
        value: "hr@example.by",
        valueRaw: "hr@example.by",
        valid: true,
      },
    ],
    ...overrides,
  };
}

describe("buildVacancyShareText", () => {
  it("puts the title, full description, contacts and listing link in one text", () => {
    expect(buildVacancyShareText(vacancy())).toBe(
      [
        "Продавец",
        "",
        "Работа в магазине у дома.",
        "Вторая строка.",
        "",
        "Телефон: +375291111111",
        "Почта: hr@example.by",
        "",
        "https://bobr.by/job/vacancy/1",
      ].join("\n"),
    );
  });

  it("keeps a doubtful contact's raw text with the approximate mark", () => {
    const text = buildVacancyShareText(
      vacancy({
        contacts: [
          {
            kind: "phone",
            value: null,
            valueRaw: "+37529l11111",
            valid: false,
          },
        ],
      }),
    );
    expect(text).toContain("Телефон: +37529l11111 (распознано приблизительно)");
    expect(text).not.toContain("Почта:");
  });

  it("drops an empty description and empty contacts without leaving blank runs", () => {
    expect(
      buildVacancyShareText(
        vacancy({
          descriptionText: "   \n  ",
          contacts: [
            { kind: "phone", value: null, valueRaw: null, valid: false },
            { kind: "email", value: "", valueRaw: "  ", valid: true },
          ],
        }),
      ),
    ).toBe(["Продавец", "", "https://bobr.by/job/vacancy/1"].join("\n"));
  });

  it("trims the title and the description edges", () => {
    const text = buildVacancyShareText(
      vacancy({ title: "  Продавец  ", descriptionText: "  Коротко.  ", contacts: [] }),
    );
    expect(text).toBe(["Продавец", "", "Коротко.", "", "https://bobr.by/job/vacancy/1"].join("\n"));
  });
});
