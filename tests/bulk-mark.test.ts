import { describe, expect, it } from "vitest";

import { cardsLeaving } from "../lib/bulk-mark";
import type { VacancyStatus, VacancyTab } from "../lib/repository";

function row(id: number, status: VacancyStatus = "none", hiddenByEmployer = false) {
  return { id, status, hiddenByEmployer };
}

describe("cardsLeaving", () => {
  it("leaves only the picked cards of «Все» when the batch hides them", () => {
    expect(cardsLeaving([row(1), row(2, "favorite"), row(3)], "all", [1, 2], "hidden")).toEqual([
      1, 2,
    ]);
  });

  it("keeps every picked card on «Все» when the batch marks them as favourites", () => {
    expect(cardsLeaving([row(1), row(2, "favorite")], "all", [1, 2], "favorite")).toEqual([]);
  });

  it("leaves only the picked cards of «Без метки»", () => {
    expect(cardsLeaving([row(1), row(2), row(3)], "unmarked", [2], "favorite")).toEqual([2]);
    expect(cardsLeaving([row(1), row(2), row(3)], "unmarked", [1, 3], "responded")).toEqual([1, 3]);
  });

  it("keeps the picked cards of «Избранное» that are marked a favourite again", () => {
    expect(cardsLeaving([row(1, "favorite")], "favorite", [1], "favorite")).toEqual([]);
    expect(cardsLeaving([row(1, "favorite"), row(2, "favorite")], "favorite", [1, 2], "none")).toEqual(
      [1, 2],
    );
  });

  it("keeps the cards of «Скрытые» that are hidden again", () => {
    expect(cardsLeaving([row(1, "hidden")], "hidden", [1], "hidden")).toEqual([]);
    // A card hidden by its employer stays on «Скрытые» even under another mark.
    expect(
      cardsLeaving([row(1, "hidden"), row(2, "none", true)], "hidden", [1, 2], "favorite"),
    ).toEqual([1]);
  });

  it("never animates a card that was not picked", () => {
    expect(cardsLeaving([row(1), row(2), row(3)], "unmarked", [2], "hidden")).toEqual([2]);
  });

  it("animates nothing without a tab, which is the detail page", () => {
    expect(cardsLeaving([row(1)], undefined, [1], "hidden")).toEqual([]);
  });

  it("animates nothing when nothing is picked", () => {
    expect(cardsLeaving([row(1), row(2)], "unmarked", [], "hidden")).toEqual([]);
  });
});
