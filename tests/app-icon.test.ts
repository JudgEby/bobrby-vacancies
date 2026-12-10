import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ICON_PATH = fileURLToPath(new URL("../app/icon.svg", import.meta.url));

function readIcon(): string {
  return readFileSync(ICON_PATH, "utf8");
}

describe("app icon", () => {
  it("is an SVG square of 192 units on a coloured background", () => {
    const svg = readIcon();
    const background = svg.match(/<rect[^>]*fill="(#[0-9a-f]{6})"/i)?.[1];

    expect(svg).toContain("<svg");
    expect(svg).toContain('viewBox="0 0 192 192"');
    expect(background).toBeDefined();
    // The whole point of the colour: two open tabs must not look the same.
    expect(background?.toLowerCase()).not.toBe("#ff090b");
  });

  it("draws the white letter as a path with both counters, and nothing external", () => {
    const svg = readIcon();
    const letter = svg.match(/<path[^>]*fill="#ffffff"[^>]*d="([^"]+)"/i)?.[1] ?? "";

    // Outer contour plus the two counters of the B.
    expect((letter.match(/M /g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("<image");
    expect(svg).not.toContain("xlink:href");
    expect(svg).not.toContain("url(");
  });
});
