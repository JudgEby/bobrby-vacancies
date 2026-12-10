import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TextSizeControl } from "../app/_components/text-size-control";

function render(percent = 100): string {
  return renderToStaticMarkup(<TextSizeControl initialPercent={percent} />);
}

describe("TextSizeControl", () => {
  it("draws a slider over the whole allowed range in 5 % steps", () => {
    const html = render();
    expect(html).toMatch(/<input[^>]*type="range"/);
    expect(html).toMatch(/min="90"/);
    expect(html).toMatch(/max="150"/);
    expect(html).toMatch(/step="5"/);
  });

  it("starts on the saved percent and prints it", () => {
    const html = render(125);
    expect(html).toMatch(/value="125"/);
    expect(html).toContain("125 %");
  });

  it("names the slider for a screen reader and shows what the ends mean", () => {
    const html = render(110);
    expect(html).toContain('aria-label="Размер текста"');
    expect(html).toContain("Размер текста");
    expect(html).toContain(">а<");
    expect(html).toContain(">А<");
  });
});
