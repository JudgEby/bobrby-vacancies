import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { TagSettings, TagSettingsList } from "../app/_components/tag-settings";

const tags = [
  { id: 3, name: "Доставка", color: "green", count: 12 },
  { id: 7, name: "Склад", color: "ochre", count: 4 },
];

function render(overrides: Partial<Parameters<typeof TagSettingsList>[0]> = {}): string {
  return renderToStaticMarkup(
    <TagSettingsList
      tags={tags}
      editing={null}
      creating={false}
      busy={false}
      error={null}
      onEdit={() => {}}
      onSave={() => {}}
      onDelete={() => {}}
      onCreateStart={() => {}}
      {...overrides}
    />,
  );
}

describe("TagSettingsList", () => {
  it("lists every tag with its colour and the number of vacancies", () => {
    const html = render();
    expect(html).toContain("Доставка");
    expect(html).toContain("Склад");
    expect(html).toContain('data-color="green"');
    expect(html).toContain(">12<");
    expect(html.match(/class="tag-row"/g)).toHaveLength(2);
  });

  it("offers to change, delete and add", () => {
    const html = render();
    expect(html.match(/Изменить/g)).toHaveLength(2);
    expect(html.match(/>Удалить</g)).toHaveLength(2);
    expect(html).toContain("Новый тэг");
  });

  it("names the tag each delete button would remove", () => {
    expect(render()).toContain('aria-label="Удалить тэг «Доставка»"');
  });

  it("turns the edited row into the form, with its own name and colour", () => {
    const html = render({ editing: 3 });
    expect(html).toContain('value="Доставка"');
    expect(html).toMatch(/data-color="green"[^>]*checked/);
    expect(html).toContain("Сохранить");
  });

  it("shows the form for a new tag when asked", () => {
    const html = render({ creating: true });
    expect(html).toContain("Создать");
    expect(html).toContain("Название тэга");
  });

  it("says the dictionary is empty and still offers the form", () => {
    const html = render({ tags: [] });
    expect(html).toContain("Тэгов пока нет");
    expect(html).toContain("Новый тэг");
  });

  it("prints the error it was handed", () => {
    expect(render({ error: "Такой тэг уже есть" })).toContain("Такой тэг уже есть");
    expect(render()).not.toContain("tag-error");
  });
});

describe("TagSettings", () => {
  it("takes the dictionary from its props instead of reading it itself", () => {
    const html = renderToStaticMarkup(<TagSettings tags={tags} />);
    expect(html).toContain('aria-label="Тэги"');
    expect(html).toContain("Доставка");
    expect(html).toContain("Новый тэг");
  });
});
