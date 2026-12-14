import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TagForm } from "../app/_components/tag-form";

const props = {
  submitLabel: "Создать",
  onSubmit: () => {},
  onCancel: () => {},
};

describe("TagForm", () => {
  it("offers one swatch per palette colour, each named", () => {
    const html = renderToStaticMarkup(<TagForm {...props} />);
    expect(html.match(/class="tag-swatch"/g)).toHaveLength(8);
    for (const label of ["зелёный", "охра", "синий", "фиолетовый", "бирюзовый", "розовый", "коричневый", "серый"]) {
      expect(html).toContain(`aria-label="Цвет: ${label}"`);
    }
  });

  it("starts on the colour it was given and on the stored name", () => {
    const html = renderToStaticMarkup(
      <TagForm {...props} initialName="Склад" initialColor="ochre" submitLabel="Сохранить" />,
    );
    expect(html).toContain('value="Склад"');
    expect(html).toContain("Сохранить");
    expect(html).toMatch(/data-color="ochre"[^>]*checked/);
  });

  it("caps the name's length", () => {
    expect(renderToStaticMarkup(<TagForm {...props} />)).toContain('maxLength="30"');
  });

  it("prints the duplicate line it was handed", () => {
    expect(renderToStaticMarkup(<TagForm {...props} error="Такой тэг уже есть" />)).toContain(
      "Такой тэг уже есть",
    );
    expect(renderToStaticMarkup(<TagForm {...props} />)).not.toContain("tag-error");
  });

  it("disables both buttons while a request runs", () => {
    const html = renderToStaticMarkup(<TagForm {...props} busy />);
    expect(html.match(/disabled=""/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});
