import type { TagSummary } from "@/lib/repository";
import { tagFilterHref, type ListFilters } from "@/lib/search";
import {
  EMPTY_TAG_FILTER,
  isTagFilterActive,
  withTag,
  withTagMode,
  type TagFilterMode,
  type TagFilterState,
} from "@/lib/tag-filter";

export interface TagFilterBarProps {
  /** The tab's tags with their counts; an empty list means no bar at all. */
  tags: TagSummary[];
  filter: TagFilterState;
  /** The tab and the search word travel with every press. */
  filters: ListFilters;
}

const MODE_LABEL: Record<TagFilterMode, string> = {
  all: "все выбранные",
  any: "любой из них",
  none: "без них",
};

/**
 * The tag filter under the tabs. Every control is a plain link, so filtering
 * works with JavaScript off, and the server renders the narrowed list. The mode
 * switch means nothing until a tag is selected, so before that it stands inert
 * rather than lying; with one tag «без них» already reads differently from the
 * other two, so all three become live at once.
 */
export function TagFilterBar({ tags, filter, filters }: TagFilterBarProps) {
  if (tags.length === 0) return null;

  const active = isTagFilterActive(filter);
  const modeReady = filter.ids.length >= 1;

  return (
    <div className="tag-bar" aria-label="Фильтр по тэгам">
      <div className="tag-bar-chips">
        {tags.map((tag) => {
          const selected = filter.ids.includes(tag.id);
          return (
            <a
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
            </a>
          );
        })}
      </div>

      <div className="tag-bar-controls">
        <span className="tag-bar-modes">
          {(Object.keys(MODE_LABEL) as TagFilterMode[]).map((mode) => {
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
              <a
                key={mode}
                className="tag-mode"
                href={tagFilterHref(filters, withTagMode(filter, mode))}
              >
                {MODE_LABEL[mode]}
              </a>
            );
          })}
        </span>

        {active ? (
          <a className="tag-reset" href={tagFilterHref(filters, EMPTY_TAG_FILTER)}>
            Сбросить
          </a>
        ) : (
          <span className="tag-reset" aria-disabled="true">
            Сбросить
          </span>
        )}
      </div>
    </div>
  );
}
