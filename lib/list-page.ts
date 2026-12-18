import type { VacancyTab } from "../core/domain/models";
import { searchHref } from "./search";
import { EMPTY_TAG_FILTER } from "./tag-filter";

export { DEFAULT_TAB, resolveTab, TAB_LABEL, TAB_ORDER } from "../core/domain/tabs";
export type { ListedTab, ListPageState } from "../core/use-cases/list-page";

/**
 * The address of one tab; the default tab needs no parameter at all. A search
 * word travels with it, so switching tabs keeps the search alive.
 */
export function tabHref(tab: VacancyTab, query: string | null = null): string {
  // A tab press drops the tag selection: the bar belongs to the tab it filters.
  return searchHref({ tab, query, filter: EMPTY_TAG_FILTER });
}
