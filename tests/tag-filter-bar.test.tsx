import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TagFilterBar } from "../app/_components/tag-filter-bar";
import type { TagSummary } from "../lib/repository";
import type { ListFilters } from "../lib/search";
import { EMPTY_TAG_FILTER, UNTAGGED_TAG_FILTER } from "../lib/tag-filter";

const filters: ListFilters = { tab: "unmarked", query: null, filter: EMPTY_TAG_FILTER };

const tags: TagSummary[] = [
  { id: 3, name: "Доставка", color: "green", count: 12 },
  { id: 7, name: "Срочно", color: "rose", count: 4 },
];

function render(tagRows: TagSummary[], filter = EMPTY_TAG_FILTER, untaggedCount = 0): string {
  return renderToStaticMarkup(
    <TagFilterBar tags={tagRows} untaggedCount={untaggedCount} filter={filter} filters={filters} />,
  );
}

describe("TagFilterBar", () => {
  it("renders nothing when the tab has no tags and the untagged filter is off", () => {
    expect(render([])).toBe("");
  });

  it("links every tag to the same list with it toggled", () => {
    const html = render(tags);
    expect(html).toContain('href="/?tags=3"');
    expect(html).toContain('href="/?tags=7"');
    expect(html).toContain("Доставка");
    expect(html).toContain(">12<");
    expect(html).toContain('aria-label="Фильтр по тэгам"');
  });

  it("keeps the search word and the tab in the chip's address", () => {
    const html = renderToStaticMarkup(
      <TagFilterBar
        tags={tags}
        untaggedCount={3}
        filter={EMPTY_TAG_FILTER}
        filters={{ tab: "all", query: "грузчик", filter: EMPTY_TAG_FILTER }}
      />,
    );
    expect(html).toContain("tab=all");
    expect(html).toContain("q=%D0%B3%D1%80%D1%83%D0%B7%D1%87%D0%B8%D0%BA");
  });

  it("marks a selected tag and links it to the list without it", () => {
    const html = render(tags, { ids: [3], mode: "all" });
    // The selected chip takes itself off; the unselected one adds itself.
    expect(html).toContain('<a class="tag-bar-chip is-active" data-color="green" href="/"');
    expect(html).toContain('href="/?tags=3.7"');
    expect(html).toContain("выбран");
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("is-active");
  });

  it("offers all three modes as links from the first selected tag", () => {
    const html = render(tags, { ids: [3], mode: "all" });
    expect(html).toContain("все выбранные");
    expect(html).toContain("любой из них");
    expect(html).toContain("без выбранных");
    // The active mode is the current state, the other two are links to it.
    expect(html).toContain('href="/?tags=3&amp;tagsMode=any"');
    expect(html).toContain('href="/?tags=3&amp;tagsMode=none"');
    expect(html).toContain('<span class="tag-mode is-active" aria-current="true">все выбранные</span>');
  });

  it("keeps the modes inert until something is selected", () => {
    const html = render(tags);
    expect(html).not.toContain("tagsMode=any");
    expect(html).not.toContain("tagsMode=none");
    expect(html.match(/aria-disabled="true"/g)?.length).toBe(4);
  });

  it("shows «без выбранных» as the active mode when the address asks for it", () => {
    const html = render(tags, { ids: [3, 7], mode: "none" });
    expect(html).toContain('href="/?tags=3.7&amp;tagsMode=any"');
    expect(html).toContain('<span class="tag-mode is-active" aria-current="true">без выбранных</span>');
  });

  it("puts the untagged chip first with its count and an address without tags", () => {
    const html = render(tags, EMPTY_TAG_FILTER, 5);
    expect(html).toContain("tag-bar-untagged");
    expect(html.indexOf("tag-bar-untagged")).toBeLessThan(html.indexOf('href="/?tags=3"'));
    expect(html).toContain('href="/?tagsMode=untagged"');
    expect(html).toContain("без тэгов");
    expect(html).toContain(">5<");
  });

  it("marks the untagged chip active and lets a tag press leave it", () => {
    const html = render(tags, UNTAGGED_TAG_FILTER, 5);
    expect(html).toContain("tag-bar-untagged is-active");
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('href="/?tags=3"');
    expect(html).toContain('class="tag-reset" href="/"');
    // The mode switch stays inert: it only applies to selected tags.
    expect(html.match(/aria-disabled="true"/g) ?? []).toHaveLength(3);
  });

  it("still shows the bar for a hand-typed untagged address on an untagged tab", () => {
    const html = render([], UNTAGGED_TAG_FILTER, 0);
    expect(html).toContain('class="tag-bar"');
    expect(html).toContain("tag-bar-untagged is-active");
    expect(html).toContain('class="tag-reset" href="/"');
  });

  it("disables the reset until something is selected", () => {
    expect(render(tags)).toContain("tag-reset");
    expect(render(tags)).toContain('aria-disabled="true"');
    expect(render(tags, { ids: [3], mode: "any" })).toContain('href="/"');
  });

  it("renders sixty chips without losing one", () => {
    const many: TagSummary[] = Array.from({ length: 60 }, (_, index) => ({
      id: index + 1,
      name: `Тэг ${index + 1}`,
      color: "grey",
      count: index,
    }));
    expect(render(many).match(/class="tag-bar-chip(?! tag-bar-untagged)[ "]/g)).toHaveLength(60);
  });
});
