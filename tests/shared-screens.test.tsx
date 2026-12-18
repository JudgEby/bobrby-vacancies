import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NotFoundScreen } from "../app/_components/not-found-screen";

describe("NotFoundScreen", () => {
  it("keeps the not-found message and the way back to the list", () => {
    const html = renderToStaticMarkup(<NotFoundScreen />);
    expect(html).toContain("Вакансия не найдена");
    expect(html).toContain('href="/"');
    expect(html).toContain("← ко всем вакансиям");
  });
});
