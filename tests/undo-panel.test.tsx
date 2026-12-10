import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { canToggle, visibleChips, UndoPanel } from "../app/_components/undo-panel";
import type { ActionChip } from "../lib/action-log";

const NOW = new Date("2026-12-10T12:00:00.000Z");

function chip(overrides: Partial<ActionChip> = {}): ActionChip {
  return {
    id: 1,
    action: "status",
    title: "Продавец",
    company: "ООО Тест",
    prevStatus: "none",
    nextStatus: "responded",
    createdAt: "2026-12-10T11:00:00.000Z",
    ...overrides,
  };
}

function chips(count: number): ActionChip[] {
  return Array.from({ length: count }, (_, index) => chip({ id: index + 1, title: `Вакансия ${index + 1}` }));
}

function render(list: ActionChip[]): string {
  return renderToStaticMarkup(<UndoPanel chips={list} now={NOW} />);
}

describe("visibleChips", () => {
  it("shows three while folded and twelve when open", () => {
    const list = chips(14);
    expect(visibleChips(list, false)).toHaveLength(3);
    expect(visibleChips(list, true)).toHaveLength(12);
  });

  it("shows everything when there is less than the folded three", () => {
    expect(visibleChips(chips(2), false)).toHaveLength(2);
  });
});

describe("canToggle", () => {
  it("offers the fold button only while more chips exist than it shows", () => {
    expect(canToggle(chips(2))).toBe(false);
    expect(canToggle(chips(3))).toBe(false);
    expect(canToggle(chips(4))).toBe(true);
  });
});

describe("UndoPanel", () => {
  it("renders nothing at all when there is nothing to undo", () => {
    expect(render([])).toBe("");
  });

  it("shows the three newest chips and offers the rest", () => {
    const html = render(chips(12));
    expect(html).toContain("Вакансия 1");
    expect(html).toContain("Вакансия 3");
    expect(html).not.toContain("Вакансия 4");
    expect(html).toContain("Ещё 9");
  });

  it("offers no toggle when every chip already fits", () => {
    const html = render(chips(2));
    expect(html).not.toContain("Ещё");
    expect(html).not.toContain("Свернуть");
  });

  it("names a chip by its action and the vacancy it touched", () => {
    const html = render([chip()]);
    expect(html).toContain("Ответил");
    expect(html).toContain("Продавец");
    expect(html).toContain("Ответил · Продавец");
  });

  it("names a batch chip by its action and the number of cards", () => {
    const html = render([
      chip({ action: "status-batch", title: "2 вакансии", prevStatus: null, nextStatus: "hidden" }),
    ]);
    expect(html).toContain("Не интересно · 2 вакансии");
    expect(html).not.toContain("работодатель");
  });

  it("names an employer chip by the employer, not by the vacancy", () => {
    const html = render([
      chip({ action: "hide-employer", title: "", company: "ОАО «Славянка»", prevStatus: null, nextStatus: null }),
    ]);
    expect(html).toContain("Скрыл работодателя · ОАО «Славянка»");
  });

  it("falls back to a plain word for an employer whose name the site never printed", () => {
    const html = render([
      chip({ action: "unhide-employer", title: "", company: null, prevStatus: null, nextStatus: null }),
    ]);
    expect(html).toContain("Вернул работодателя · работодатель");
  });

  it("puts the moment of the action in the chip's tooltip", () => {
    expect(render([chip()])).toContain("10 декабря, 14:00");
  });

  it("asks before undoing, in a dialog that names the action", () => {
    const html = render([chip()]);
    expect(html).toContain("<dialog");
    expect(html).toContain("Отменить действие?");
    expect(html).toContain("Ответил · Продавец");
    expect(html).not.toContain("<dialog open");
  });

  it("lets the owner walk away from the question", () => {
    const html = render([chip()]);
    expect(html).toContain("Отменить действие");
    expect(html).toContain("Закрыть");
  });

  it("marks each chip as a button that undoes it", () => {
    const html = render([chip()]);
    expect(html).toContain('class="undo-chip"');
    expect(html).toContain("<button");
    expect(html).toContain("Отменить: Ответил · Продавец");
  });
});
