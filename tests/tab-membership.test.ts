import { describe, expect, it } from "vitest";

import { leavesTab, stateAfter, staysOnTab, type CardState } from "../lib/tab-membership";
import type { VacancyStatus, VacancyTab } from "../lib/repository";

function stays(tab: VacancyTab, status: VacancyStatus, employerHidden = false): boolean {
  return staysOnTab(tab, { status, employerHidden });
}

describe("staysOnTab", () => {
  it("keeps an unmarked card only while it has no mark", () => {
    expect(stays("unmarked", "none")).toBe(true);
    expect(stays("unmarked", "favorite")).toBe(false);
    expect(stays("unmarked", "responded")).toBe(false);
    expect(stays("unmarked", "hidden")).toBe(false);
  });

  it("keeps every card on «Все» except a hidden one", () => {
    expect(stays("all", "none")).toBe(true);
    expect(stays("all", "favorite")).toBe(true);
    expect(stays("all", "responded")).toBe(true);
    expect(stays("all", "hidden")).toBe(false);
  });

  it("treats «Новые» like «Все»", () => {
    expect(stays("new", "responded")).toBe(true);
    expect(stays("new", "hidden")).toBe(false);
  });

  it("keeps only its own mark on «Избранное» and «Ответил»", () => {
    expect(stays("favorite", "favorite")).toBe(true);
    expect(stays("favorite", "responded")).toBe(false);
    expect(stays("favorite", "none")).toBe(false);
    expect(stays("responded", "responded")).toBe(true);
    expect(stays("responded", "favorite")).toBe(false);
  });

  it("drops only a hidden card from «Архивные», since the archive ignores employer hides", () => {
    expect(stays("archived", "none")).toBe(true);
    expect(stays("archived", "favorite")).toBe(true);
    expect(stays("archived", "hidden")).toBe(false);
    expect(stays("archived", "none", true)).toBe(true);
  });

  it("keeps the hidden tab for anything hidden there", () => {
    expect(stays("hidden", "hidden")).toBe(true);
    expect(stays("hidden", "none", true)).toBe(true);
    expect(stays("hidden", "none", false)).toBe(false);
    expect(stays("hidden", "favorite", false)).toBe(false);
  });

  it("drops a card from every live tab when its employer becomes hidden", () => {
    expect(stays("unmarked", "none", true)).toBe(false);
    expect(stays("all", "favorite", true)).toBe(false);
    expect(stays("new", "responded", true)).toBe(false);
  });
});

describe("stateAfter", () => {
  const favorite: CardState = { status: "favorite", employerHidden: false };

  it("takes the status the button produces and leaves the employer alone", () => {
    expect(stateAfter(favorite, { action: "status", status: "responded" })).toEqual({
      status: "responded",
      employerHidden: false,
    });
  });

  it("hides and restores the employer without touching the mark", () => {
    expect(stateAfter(favorite, { action: "hide-employer" })).toEqual({
      status: "favorite",
      employerHidden: true,
    });
    expect(
      stateAfter({ status: "none", employerHidden: true }, { action: "unhide-employer" }),
    ).toEqual({ status: "none", employerHidden: false });
  });
});

describe("leavesTab", () => {
  const unmarked: CardState = { status: "none", employerHidden: false };

  it("tells the card to fade when the press takes it off the tab", () => {
    expect(leavesTab("all", unmarked, { action: "status", status: "hidden" })).toBe(true);
    expect(leavesTab("unmarked", unmarked, { action: "status", status: "responded" })).toBe(true);
    expect(leavesTab("favorite", unmarked, { action: "hide-employer" })).toBe(true);
  });

  it("keeps the card still when it stays, as a mark on «Все» does", () => {
    expect(leavesTab("all", unmarked, { action: "status", status: "responded" })).toBe(false);
    expect(leavesTab("favorite", unmarked, { action: "status", status: "favorite" })).toBe(false);
    expect(leavesTab("hidden", unmarked, { action: "hide-employer" })).toBe(false);
  });

  it("animates nothing where there is no tab, which is the detail page", () => {
    expect(leavesTab(undefined, unmarked, { action: "status", status: "hidden" })).toBe(false);
  });
});
