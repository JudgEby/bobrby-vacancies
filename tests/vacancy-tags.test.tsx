import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { VacancyTags } from "../app/_components/vacancy-tags";

const delivery = { id: 3, name: "Доставка", color: "green" };

describe("VacancyTags", () => {
  it("shows a quiet way to add a tag when there are none", () => {
    const html = renderToStaticMarkup(<VacancyTags vacancyId={1} initialTags={[]} />);
    expect(html).toContain("+ тэг");
    expect(html).not.toContain("tag-chip");
  });

  it("shows chips with a remove button carrying the tag's name", () => {
    const html = renderToStaticMarkup(<VacancyTags vacancyId={1} initialTags={[delivery]} />);
    expect(html).toContain("Доставка");
    expect(html).toContain('aria-label="Снять тэг «Доставка»"');
    expect(html).toContain('data-color="green"');
    expect(html).toContain('aria-label="Добавить тэг"');
  });

  it("names the block for a screen reader", () => {
    expect(renderToStaticMarkup(<VacancyTags vacancyId={1} initialTags={[]} />)).toContain(
      'aria-label="Тэги вакансии"',
    );
  });

  it("renders twelve chips without losing one", () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      id: index + 1,
      name: `Тэг ${index + 1}`,
      color: "grey",
    }));
    expect(
      renderToStaticMarkup(<VacancyTags vacancyId={1} initialTags={many} />).match(
        /class="tag-chip"/g,
      ),
    ).toHaveLength(12);
  });
});
