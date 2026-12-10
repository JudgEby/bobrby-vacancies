import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The goodbye a card plays when a mark takes it off the tab was picked by eye in
 * a sandbox page: rise 20 px, shrink to 0.90, soften with a 7 px blur, over
 * 0.31 s. These numbers live in one place — the stylesheet — and this test keeps
 * them from drifting away from the choice.
 */
const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");

function block(selector: string): string {
  const start = css.indexOf(selector);
  expect(start, `${selector} must exist`).toBeGreaterThan(-1);
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(open, index + 1);
    }
  }
  throw new Error(`${selector} has no closing brace`);
}

describe("card leave animation", () => {
  it("runs for 0.31 s with ease-in-out", () => {
    const rule = block(".card.is-leaving");
    expect(rule).toContain("card-leave 0.31s ease-in-out");
  });

  it("rises, shrinks and softens", () => {
    const frames = block("@keyframes card-leave");
    expect(frames).toContain("translateY(-20px)");
    expect(frames).toContain("scale(0.9)");
    expect(frames).toContain("blur(7px)");
    expect(frames).toContain("opacity: 0");
  });

  it("is dropped by the reduced-motion block, which the component also honours", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("animation: none !important");
  });
});
