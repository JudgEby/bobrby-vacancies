import { describe, expect, it } from "vitest";

import { cardsLeaving } from "../lib/bulk-mark";
import type { VacancyStatus, VacancyTab } from "../lib/repository";

function row(id: number, status: VacancyStatus = "none", hiddenByEmployer = false) {
  return { id, status, hiddenByEmployer };
}

describe("cardsLeaving", () => {
  it("leaves every card on «Все» when the batch hides them", () => {
    expect(cardsLeaving([row(1), row(2, "favorite")], "all", "hidden")).toEqual([1, 2]);
  });

  it("keeps every card on «Все» when the batch marks them as favourites", () => {
    expect(cardsLeaving([row(1), row(2, "favorite")], "all", "favorite")).toEqual([]);
  });

  it("leaves every card of «Без метки» whatever mark the batch writes", () => {
    expect(cardsLeaving([row(1), row(2)], "unmarked", "favorite")).toEqual([1, 2]);
    expect(cardsLeaving([row(1), row(2)], "unmarked", "responded")).toEqual([1, 2]);
  });

  it("keeps the cards of «Избранное» that are marked a favourite again", () => {
    expect(cardsLeaving([row(1, "favorite"), row(2, "favorite")], "favorite", "favorite")).toEqual(
      [],
    );
    expect(cardsLeaving([row(1, "favorite"), row(2, "favorite")], "favorite", "none")).toEqual([
      1, 2,
    ]);
  });

  it("keeps the cards of «Скрытые» that are hidden again", () => {
    expect(cardsLeaving([row(1, "hidden"), row(2, "none", true)], "hidden", "hidden")).toEqual([]);
    // A card hidden by its employer stays on «Скрытые» even under another mark.
    expect(cardsLeaving([row(1, "hidden"), row(2, "none", true)], "hidden", "favorite")).toEqual([
      1,
    ]);
    expect(cardsLeaving([row(5, "hidden")], "hidden", "favorite")).toEqual([5]);
  });

  it("animates nothing without a tab, which is the detail page", () => {
    expect(cardsLeaving([row(1)], undefined, "hidden")).toEqual([]);
  });
});
