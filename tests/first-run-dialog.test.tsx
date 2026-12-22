import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FirstRunDialog } from "../app/_components/first-run-dialog";

function render(): string {
  return renderToStaticMarkup(<FirstRunDialog onUpdate={() => {}} onSync={() => {}} />);
}

describe("FirstRunDialog", () => {
  it("asks the first-run question with the two choices", () => {
    const html = render();
    expect(html).toContain("Обновить вакансии или синхронизировать?");
    expect(html).toContain("Список вакансий пока пуст.");
    expect(html).toContain(">Обновить сейчас</button>");
    expect(html).toContain(">Синхронизировать</button>");
  });

  it("is a native dialog labelled by its heading with no third way out", () => {
    const html = render();
    const labelled = html.match(/<dialog[^>]*aria-labelledby="([^"]+)"/);
    expect(labelled).not.toBeNull();
    expect(html).toContain(`<h2 id="${labelled?.[1]}"`);
    expect(html.match(/<button/g)).toHaveLength(2);
  });
});
