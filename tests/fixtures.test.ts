import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(join(process.cwd(), "tests", "fixtures", name), "utf8");

// These tests pin the snapshot itself. A refresh of the fixtures that changes a
// count must fail here first, so the parser tests downstream are reviewed too.
describe("fixtures", () => {
  it("page 1 has 49 cards and one promo banner", () => {
    const html = read("page-1.html");
    expect(html.match(/class="obn__item"/g)?.length).toBe(49);
    expect(html.match(/class="obn__fullimage"/g)?.length).toBe(1);
    expect(html).toContain('rec_id="15_3989739"');
  });

  it("page 2 has 50 cards and no promo banner", () => {
    const html = read("page-2.html");
    expect(html.match(/class="obn__item"/g)?.length).toBe(50);
    expect(html).not.toContain('class="obn__fullimage"');
  });

  it("both pages repeat an out-of-list advertising rec_id", () => {
    for (const html of [read("page-1.html"), read("page-2.html")]) {
      expect(html.match(/rec_id="15_\d+"/g)?.length).toBe(51);
      expect(html).toContain('rec_id="15_3874568"');
    }
  });

  it("both pages print the same total and the highest page", () => {
    for (const html of [read("page-1.html"), read("page-2.html")]) {
      expect(html).toMatch(/<span class="page_listing_counter">939<\/span>/);
      expect(html).toContain('data-page="19"');
    }
  });
});
