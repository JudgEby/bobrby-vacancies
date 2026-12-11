import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { VacancyNote } from "../app/_components/vacancy-note";

describe("VacancyNote", () => {
  it("offers a quiet way to add a note when there is none", () => {
    const html = renderToStaticMarkup(<VacancyNote vacancyId={1} note={null} />);
    expect(html).toContain("добавить заметку");
    expect(html).not.toContain("<textarea");
  });

  it("treats an empty stored note as no note", () => {
    expect(renderToStaticMarkup(<VacancyNote vacancyId={1} note="" />)).toContain(
      "добавить заметку",
    );
  });

  it("shows the saved note with its own edit button and no editor", () => {
    const html = renderToStaticMarkup(<VacancyNote vacancyId={1} note="обещали перезвонить" />);
    expect(html).toContain("обещали перезвонить");
    expect(html).toContain("Изменить");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("добавить заметку");
  });

  it("keeps the note's own line breaks in the text", () => {
    const html = renderToStaticMarkup(<VacancyNote vacancyId={1} note={"первая\nвторая"} />);
    expect(html).toContain("первая\nвторая");
  });

  it("gives the block a name a screen reader can announce", () => {
    const html = renderToStaticMarkup(<VacancyNote vacancyId={1} note="обещали перезвонить" />);
    expect(html).toContain('aria-label="Заметка к вакансии"');
  });
});
