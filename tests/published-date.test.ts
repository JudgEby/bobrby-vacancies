import { describe, expect, it } from "vitest";
import { ParserError, parsePublishedDate } from "../lib/parser";

const at = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m - 1, d, h, min);

describe("parsePublishedDate", () => {
  it("keeps the current year for a date earlier this year", () => {
    const d = parsePublishedDate("9 декабря 16:18", at(2026, 12, 9, 18));
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2026, 12, 9]);
    expect([d.getHours(), d.getMinutes()]).toEqual([16, 18]);
  });

  it("drops to the previous year when the date would be far in the future", () => {
    const d = parsePublishedDate("31 декабря 23:00", at(2026, 1, 1, 10));
    expect(d.getFullYear()).toBe(2025);
  });

  it("keeps the current year for a few hours in the future", () => {
    const d = parsePublishedDate("1 января 20:00", at(2026, 1, 1, 10));
    expect(d.getFullYear()).toBe(2026);
  });

  it("accepts a date without a time", () => {
    const d = parsePublishedDate("5 мая", at(2026, 12, 9));
    expect([d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]).toEqual([5, 5, 0, 0]);
  });

  it("rejects a day that does not exist in that month", () => {
    expect(() => parsePublishedDate("31 февраля 10:00", at(2026, 3, 1))).toThrow(ParserError);
    expect(() => parsePublishedDate("29 февраля 10:00", at(2026, 3, 1))).toThrow(ParserError);
  });

  it("accepts 29 February in a leap year", () => {
    const d = parsePublishedDate("29 февраля 10:00", at(2024, 3, 1));
    expect([d.getMonth() + 1, d.getDate()]).toEqual([2, 29]);
  });

  it("rejects an unknown format", () => {
    expect(() => parsePublishedDate("вчера", at(2026, 12, 9))).toThrow(ParserError);
  });
});
