import { describe, expect, it } from "vitest";

import { SPLASH_TITLE, splashHtml, splashUrl } from "../electron/splash";

describe("splash screen", () => {
  it("is a self-contained Russian HTML page", () => {
    const html = splashHtml();

    expect(html).toContain('lang="ru"');
    expect(html).toContain(`<title>${SPLASH_TITLE}</title>`);
    expect(html).toContain("Загружаем");
  });

  it("loads no external resource and runs no script", () => {
    const html = splashHtml();

    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<link/i);
    expect(html).not.toMatch(/src=/i);
  });

  it("is a data URL that decodes back to the page", () => {
    const url = splashUrl();
    const prefix = "data:text/html;charset=utf-8,";

    expect(url.startsWith(prefix)).toBe(true);
    expect(decodeURIComponent(url.slice(prefix.length))).toBe(splashHtml());
  });
});
