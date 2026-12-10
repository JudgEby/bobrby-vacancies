import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ICON_PATH = fileURLToPath(new URL("../app/icon.svg", import.meta.url));

function readIcon(): string {
  return readFileSync(ICON_PATH, "utf8");
}

describe("app icon", () => {
  it("is an SVG square of 192 units with the violet background", () => {
    const svg = readIcon();

    expect(svg).toContain("<svg");
    expect(svg).toContain('viewBox="0 0 192 192"');
    expect(svg).toMatch(/<rect[^>]*fill="#6D28D9"/i);
  });

  it("draws the white letter as a path, with no font or embedded image", () => {
    const svg = readIcon();

    expect(svg).toMatch(/<path[^>]*fill="#ffffff"[^>]*d="[^"]+"/i);
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("<image");
    expect(svg).not.toContain("xlink:href");
    expect(svg).not.toContain("url(");
  });
});
