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
      busyCreate={false}
      onToggle={() => {}}
      onCreate={() => {}}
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

  it("shows the error line the island hands it", () => {
    expect(render({ error: "Не удалось сохранить. Попробуйте ещё раз." })).toContain(
      "Не удалось сохранить",
    );
    expect(render()).not.toContain("tag-error");
  });

  it("says so when the dictionary is empty but keeps the way to fill it", () => {
    const html = render({ tags: [], attached: [] });
    expect(html).toContain("Новый тэг");
    expect(html).not.toContain("type=\"checkbox\"");
  });
});
