/**
 * The tag filter: which tags narrow the list and how. The rules live here free
 * of SQLite and React so the list page, the filter bar and the browser islands
 * all read the same state and build the same address.
 */
export type TagFilterMode = "all" | "any" | "none";

export interface TagFilterState {
  /** Selected tag ids, ascending and without repeats. */
  ids: number[];
  /** «все выбранные» (`all`), «любой из них» (`any`) or «без них» (`none`). */
  mode: TagFilterMode;
}

/** Nothing selected: the list is the whole tab. */
export const EMPTY_TAG_FILTER: TagFilterState = { ids: [], mode: "all" };

/**
 * How many tags one filter may hold. A selection this wide already covers a
 * whole dictionary in a home tracker; beyond it the address is a typo.
 */
export const TAG_FILTER_MAX = 40;

function modeOf(raw: string | string[] | undefined): TagFilterMode {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === "any") return "any";
  if (value === "none") return "none";
  return "all";
}

/**
 * The filter an address asks for. Both `?tags=3.7` and a repeated `?tags=3&tags=7`
 * are understood; anything that is not a positive whole number is dropped, so a
 * hand-typed address never reaches a query.
 */
export function parseTagFilter(
  rawTags: string | string[] | undefined,
  rawMode: string | string[] | undefined,
): TagFilterState {
  const parts = rawTags === undefined ? [] : Array.isArray(rawTags) ? rawTags : [rawTags];
  const numbers = parts
    .join(".")
    .split(/[.,]/)
    .map((part) => Number(part))
    .filter((value) => Number.isInteger(value) && value > 0);
  const ids = [...new Set(numbers)].sort((left, right) => left - right).slice(0, TAG_FILTER_MAX);
  return { ids, mode: modeOf(rawMode) };
}

export function isTagFilterActive(filter: TagFilterState): boolean {
  return filter.ids.length > 0;
}

/** One chip pressed: a new tag is added, a selected one leaves. */
export function withTag(filter: TagFilterState, id: number): TagFilterState {
  if (filter.ids.includes(id)) {
    return { ids: filter.ids.filter((existing) => existing !== id), mode: filter.mode };
  }
  if (filter.ids.length >= TAG_FILTER_MAX) return filter;
  return { ids: [...filter.ids, id].sort((left, right) => left - right), mode: filter.mode };
}

export function withTagMode(filter: TagFilterState, mode: TagFilterMode): TagFilterState {
  return { ids: filter.ids, mode };
}

/** The address parameters the filter adds: `tags` and, outside `all`, `tagsMode`. */
export function tagFilterParams(filter: TagFilterState): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.ids.length === 0) return params;
  params.set("tags", filter.ids.join("."));
  if (filter.mode !== "all") params.set("tagsMode", filter.mode);
  return params;
}
