import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ThemeControl } from "../app/_components/theme-control";
import { THEME_IDS } from "../lib/theme";

function render(initialTheme: Parameters<typeof ThemeControl>[0]["initialTheme"]): string {
  return renderToStaticMarkup(<ThemeControl initialTheme={initialTheme} />);
}

describe("ThemeControl", () => {
  it("draws a labelled group of the seven themes in order", () => {
    const html = render("light");
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-labelledby="theme-label"');
    expect(html).toContain('id="theme-label"');
    expect(html).toContain("Оформление");
    expect(html.match(/role="radio"/g)).toHaveLength(THEME_IDS.length);

    const names = [
      "Светлая",
      "Тёмная бумага",
      "Графит",
      "Полночь",
      "Сумерки",
      "Какао",
      "Морская дымка",
    ];
    let previous = -1;
    for (const name of names) {
      const at = html.indexOf(`>${name}<`);
      expect(at, `${name} is listed`).toBeGreaterThan(previous);
      previous = at;
    }
  });

  it("marks only the saved theme as checked and tabbable", () => {
    const html = render("cocoa");
    const options = html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(options).toHaveLength(7);
    const checked = options.filter((tag) => tag.includes('aria-checked="true"'));
    expect(checked).toHaveLength(1);
    expect(checked[0]).toContain('data-theme-option="cocoa"');
    for (const tag of options) {
      expect(tag).toContain('type="button"');
      expect(tag).toContain(tag === checked[0] ? 'tabindex="0"' : 'tabindex="-1"');
    }
  });

  it("shows each theme's paper and accent in its swatch", () => {
    const html = render("light");
    expect(html).toContain("#1a1612");
    expect(html).toContain("#7ec89e");
    expect(html).toContain("#37322b");
    expect(html).toContain("#8ed2a8");
    expect(html).toContain("#2d353e");
    expect(html).toContain("#7fd0b4");
  });
});
