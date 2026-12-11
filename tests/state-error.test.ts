import { describe, expect, it } from "vitest";

import { stateErrorMessage } from "../lib/state";

describe("stateErrorMessage", () => {
  it("explains a vacancy the refreshed database no longer has", () => {
    expect(stateErrorMessage(404)).toContain("Вакансия не найдена");
  });

  it("explains why an employer cannot be hidden without a UNP", () => {
    expect(stateErrorMessage(409)).toContain("нет УНП");
  });

  it("offers a retry for anything else", () => {
    expect(stateErrorMessage(500)).toBe("Не удалось сохранить. Попробуйте ещё раз.");
  });
});
