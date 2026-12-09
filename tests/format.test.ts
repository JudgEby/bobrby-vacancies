import { describe, expect, it } from "vitest";

import { formatPublished, formatSyncMoment, pluralVacancies } from "../lib/format";

const NOW = new Date("2026-12-09T16:00:00.000Z");

describe("formatPublished", () => {
  it("prints the day, the month and the Minsk time of the current year", () => {
    expect(formatPublished("2026-12-09T15:45:00.000Z", NOW)).toBe("9 декабря, 18:45");
  });

  it("adds the year when it differs from now", () => {
    expect(formatPublished("2025-01-05T06:05:00.000Z", NOW)).toBe("5 января 2025, 09:05");
  });
});

describe("formatSyncMoment", () => {
  it("says сегодня for the same Minsk day", () => {
    expect(formatSyncMoment("2026-12-09T10:05:00.000Z", NOW)).toBe("сегодня, 13:05");
  });

  it("says вчера for the previous Minsk day", () => {
    expect(formatSyncMoment("2026-12-08T10:05:00.000Z", NOW)).toBe("вчера, 13:05");
  });

  it("prints the date otherwise", () => {
    expect(formatSyncMoment("2026-12-01T10:05:00.000Z", NOW)).toBe("1 декабря, 13:05");
  });

  it("keeps the year of an older sync visible", () => {
    expect(formatSyncMoment("2025-03-04T10:05:00.000Z", NOW)).toBe("4 марта 2025, 13:05");
  });
});

describe("pluralVacancies", () => {
  it("follows the Russian plural rule", () => {
    expect(pluralVacancies(0)).toBe("0 вакансий");
    expect(pluralVacancies(1)).toBe("1 вакансия");
    expect(pluralVacancies(3)).toBe("3 вакансии");
    expect(pluralVacancies(11)).toBe("11 вакансий");
    expect(pluralVacancies(21)).toBe("21 вакансия");
    expect(pluralVacancies(938)).toBe("938 вакансий");
  });
});
