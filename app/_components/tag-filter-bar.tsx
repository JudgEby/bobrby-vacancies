import { AppLink } from "@/app/_ui/app-link";

import type { TagSummary } from "@/lib/repository";
import { tagFilterHref, type ListFilters } from "@/lib/search";
import {
  EMPTY_TAG_FILTER,
  UNTAGGED_TAG_FILTER,
  isTagFilterActive,
  withTag,
  withTagMode,
  type TagFilterState,
} from "@/lib/tag-filter";

export interface TagFilterBarProps {
  /** The tab's tags with their counts; empty when the tab uses none. */
  tags: TagSummary[];
  /** How many of the tab's vacancies carry no tag at all. */
  untaggedCount: number;
  filter: TagFilterState;
  /** The tab and the search word travel with every press. */
  filters: ListFilters;
}

const TAG_MODES = ["all", "any", "none"] as const;
type TagMode = (typeof TAG_MODES)[number];

const MODE_LABEL: Record<TagMode, string> = {
  all: "все выбранные",
  any: "любой из них",
  none: "без выбранных",
};

/**
 * The tag filter under the tabs. Every control is a plain link, so filtering
 * works with JavaScript off, and the server renders the narrowed list. The
 * first chip shows the tab's vacancies with no tags at all; the mode switch
 * means nothing until a tag is selected, so before that it stands inert rather
 * than lying, and with one tag «без выбранных» already reads differently from
 * the other two, so all three become live at once.
 */
export function TagFilterBar({ tags, untaggedCount, filter, filters }: TagFilterBarProps) {
  const untagged = filter.mode === "untagged";
  if (tags.length === 0 && !untagged) return null;

  const active = isTagFilterActive(filter);
  const modeReady = filter.ids.length >= 1;

  return (
    <div className="tag-bar" aria-label="Фильтр по тэгам">
      <div className="tag-bar-chips">
        <AppLink
          className={
            untagged ? "tag-bar-chip tag-bar-untagged is-active" : "tag-bar-chip tag-bar-untagged"
          }
          href={tagFilterHref(filters, untagged ? EMPTY_TAG_FILTER : UNTAGGED_TAG_FILTER)}
          aria-current={untagged ? "true" : undefined}
        >
          без тэгов
          <span className="tag-bar-count">{untaggedCount}</span>
          {untagged ? <span className="sr-only">выбран</span> : null}
        </AppLink>
        {tags.map((tag) => {
          const selected = filter.ids.includes(tag.id);
          return (
            <AppLink
              key={tag.id}
              className={selected ? "tag-bar-chip is-active" : "tag-bar-chip"}
              data-color={tag.color}
              href={tagFilterHref(filters, withTag(filter, tag.id))}
              aria-current={selected ? "true" : undefined}
            >
              <span className="tag-dot" aria-hidden="true" />
              {tag.name}
              <span className="tag-bar-count">{tag.count}</span>
              {selected ? <span className="sr-only">выбран</span> : null}
            </AppLink>
          );
        })}
      </div>

      <div className="tag-bar-controls">
        <span className="tag-bar-modes">
          {TAG_MODES.map((mode) => {
            const current = filter.mode === mode;
            if (!modeReady || current) {
              return (
                <span
                  key={mode}
                  className={current ? "tag-mode is-active" : "tag-mode"}
                  aria-current={current ? "true" : undefined}
                  aria-disabled={modeReady ? undefined : "true"}
                >
                  {MODE_LABEL[mode]}
                </span>
              );
            }
            return (
              <AppLink
                key={mode}
                className="tag-mode"
                href={tagFilterHref(filters, withTagMode(filter, mode))}
              >
                {MODE_LABEL[mode]}
              </AppLink>
            );
          })}
        </span>

        {active ? (
          <AppLink className="tag-reset" href={tagFilterHref(filters, EMPTY_TAG_FILTER)}>
            Сбросить
          </AppLink>
        ) : (
          <span className="tag-reset" aria-disabled="true">
            Сбросить
          </span>
        )}
      </div>
    </div>
  );
}
