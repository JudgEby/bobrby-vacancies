import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BulkBar, bulkQuestion } from "../app/_components/bulk-bar";

function render(count: number, extra: { busy?: boolean; error?: string | null } = {}): string {
  return renderToStaticMarkup(
    <BulkBar
      count={count}
      busy={extra.busy ?? false}
      error={extra.error ?? null}
      onApply={() => {}}
      onClear={() => {}}
    />,
  );
}

describe("BulkBar", () => {
  it("shows the count and the five actions", () => {
    const html = render(3);
    expect(html).toContain("Выбрано: 3");
    for (const label of [
      "Не интересно",
      "В избранное",
      "В Ответил",
      "Снять метку",
      "Снять выделение",
    ]) {
      expect(html).toContain(label);
    }
  });

  it("keeps the dialog closed until a press", () => {
    expect(render(12)).not.toContain("<dialog open");
  });

  it("shows a failure line", () => {
    expect(render(2, { error: "Не удалось сохранить." })).toContain("Не удалось сохранить.");
  });

  it("disables the buttons while a request is on its way", () => {
    expect(render(2, { busy: true })).toContain("disabled");
  });
});

describe("bulkQuestion", () => {
  it("asks about the whole batch, naming all three marks", () => {
    expect(bulkQuestion("hidden", 12).text).toBe(
      "12 вакансий получат метку «не интересно» и уйдут с этой вкладки.",
    );
    expect(bulkQuestion("favorite", 12).text).toBe("12 вакансий получат метку «в избранном».");
    expect(bulkQuestion("responded", 12).text).toBe("12 вакансий получат метку «ответил».");
  });

  it("says that clearing a mark changes nothing else", () => {
    expect(bulkQuestion("none", 12)).toEqual({
      title: "Снять метку?",
      text: "12 вакансий лишатся отметки.",
      confirm: "Снять метку",
    });
  });

  it("says that dropping the selection leaves the marks alone", () => {
    expect(bulkQuestion("clear", 12).text).toBe(
      "12 вакансий выйдут из выделения. Метки не меняются.",
    );
  });

  it("speaks of one card in the singular and of two in the few form", () => {
    expect(bulkQuestion("hidden", 1).text).toBe(
      "1 вакансия получит метку «не интересно» и уйдёт с этой вкладки.",
    );
    expect(bulkQuestion("none", 1).text).toBe("1 вакансия лишится отметки.");
    expect(bulkQuestion("hidden", 2).text).toBe(
      "2 вакансии получат метку «не интересно» и уйдут с этой вкладки.",
    );
    expect(bulkQuestion("clear", 1).text).toBe("1 вакансия выйдет из выделения. Метки не меняются.");
  });
});
