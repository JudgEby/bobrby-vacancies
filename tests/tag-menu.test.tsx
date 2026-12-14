import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TagMenu } from "../app/_components/tag-menu";

const tags = [
  { id: 3, name: "Доставка", color: "green", count: 12 },
  { id: 7, name: "Срочно", color: "rose", count: 4 },
  { id: 9, name: "Склад", color: "ochre", count: 0 },
];

function render(overrides: Partial<Parameters<typeof TagMenu>[0]> = {}): string {
  return renderToStaticMarkup(
    <TagMenu
      tags={tags}
      attached={[3]}
      pending={[]}
      error={null}
      formError={null}
      busyCreate={false}
      onToggle={() => {}}
      onCreate={async () => true}
      onClose={() => {}}
      {...overrides}
    />,
  );
}

describe("TagMenu", () => {
  it("lists every tag with a checkbox, ticking the attached ones", () => {
    const html = render();
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html).toContain("Доставка");
    expect(html).toContain("Склад");
    expect(html.match(/checked=""/g)).toHaveLength(1);
  });

  it("names the kind of each tag through its colour dot", () => {
    const html = render();
    expect(html).toContain('class="tag-dot" data-color="green"');
    expect(html).toContain('data-color="rose"');
  });

  it("disables the row of a tag with a request in flight", () => {
    const html = render({ pending: [3] });
    expect(html).toMatch(/type="checkbox"[^>]*disabled/);
  });

  it("offers the way to a new tag", () => {
    expect(render()).toContain("Новый тэг");
  });

  it("shows a refused press at the menu's own level, not under the form", () => {
    const html = render({ error: "Не удалось сохранить. Попробуйте ещё раз." });
    expect(html).toContain("Не удалось сохранить");
    // The line belongs to the list of tags, so it stands above the create row.
    expect(html.indexOf("Не удалось сохранить")).toBeLessThan(html.indexOf("+ Новый тэг"));
    expect(render()).not.toContain("tag-error");
  });

  it("leaves the form's own refusal to the form", () => {
    expect(render({ formError: "Такой тэг уже есть" })).not.toContain("Такой тэг уже есть");
  });

  it("starts downward with no inline height before the screen has been measured", () => {
    const html = render();
    expect(html).toContain('class="tag-menu"');
    expect(html).not.toContain("is-up");
    expect(html).not.toContain("max-height");
  });

  it("says so when the dictionary is empty but keeps the way to fill it", () => {
    const html = render({ tags: [], attached: [] });
    expect(html).toContain("Новый тэг");
    expect(html).not.toContain("type=\"checkbox\"");
  });
});
