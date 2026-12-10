import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The bulk bar sits at the bottom of the window and must wear the same pill
 * buttons as a card's own action row. The styles live in one rule that names
 * both rows; a selector that drifted apart would leave the bar with the
 * browser's grey default buttons, which is exactly what happened once.
 */
const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");

describe("bulk bar buttons", () => {
  it("share the card's pill rule", () => {
    expect(css).toContain(".card-actions button,\n.bulk-bar button {");
  });

  it("keep the pill shape and the hover accent", () => {
    const start = css.indexOf(".card-actions button,\n.bulk-bar button {");
    const rule = css.slice(start, css.indexOf("}", start));
    expect(rule).toContain("border-radius: 999px");
    expect(rule).toContain("font: inherit");
    expect(css).toContain(".card-actions button:hover:not(:disabled),\n.bulk-bar button:hover:not(:disabled) {");
    expect(css).toContain(".card-actions button:disabled,\n.bulk-bar button:disabled {");
  });
});
