import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The owner's Windows turns animation effects off, so the browser asks for
 * reduced motion and the page-wide block removes every transition and
 * animation. Three signals are exempt because they carry meaning rather than
 * decoration: the card's goodbye, the crawl bar's growth and its indeterminate
 * slide — a frozen bar reads as a hung crawl.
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

/** The last `@media (prefers-reduced-motion: reduce)` block in the file. */
function reducedMotion(): string {
  const at = css.lastIndexOf("@media (prefers-reduced-motion: reduce)");
  expect(at).toBeGreaterThan(-1);
  return block(css.slice(at));
}

describe("reduced-motion exemptions", () => {
  it("still switches everything else off", () => {
    const media = reducedMotion();
    expect(media).toContain("animation: none !important");
    expect(media).toContain("transition: none !important");
  });

  it("keeps the crawl bar growing instead of jumping", () => {
    expect(reducedMotion()).toContain("transition: width 0.4s ease !important;");
  });

  it("keeps the indeterminate crawl bar sliding", () => {
    expect(reducedMotion()).toContain("animation: sync-slide 1.4s ease-in-out infinite !important;");
  });

  it("keeps the card's goodbye playing", () => {
    expect(reducedMotion()).toContain("animation: card-leave 0.31s ease-in-out forwards !important;");
  });
});

// The stylesheet is the only place these rules live; a quick guard that the
// blocks the exemptions name still exist above the media query.
describe("the animated rules the exemptions refer to", () => {
  it("declares the bar growth and its slide outside the media query", () => {
    expect(block(".sync-bar-fill")).toContain("width 0.4s ease");
    expect(block(".sync-bar.is-indeterminate .sync-bar-fill")).toContain("sync-slide 1.4s");
  });

  it("has a sync-slide keyframe to play", () => {
    expect(block("@keyframes sync-slide")).toContain("translateX(-100%)");
    expect(block("@keyframes sync-slide")).toContain("translateX(300%)");
  });
});
