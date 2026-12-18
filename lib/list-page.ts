import type Database from "better-sqlite3";

import {
  countTagsInTab,
  countUntaggedInTab,
  countVacancies,
  listTags,
  listVacancies,
  resolveTagFilter,
  type TagSummary,
  type VacancySummary,
  type VacancyTab,
} from "./repository";
import { readRecentActions, type ActionChip } from "./action-log";
import { UNDO_CHIPS_EXPANDED } from "./undo-strip";
import { resolveShown } from "./list-paging";
import { parseSearchQuery, searchHref } from "./search";
import { EMPTY_TAG_FILTER, isTagFilterActive, type TagFilterState } from "./tag-filter";
import { sortTags } from "./tags";
import { buildSyncStatus, type SyncStatus } from "./sync-control";
import { DEFAULT_TAB, resolveTab, TAB_LABEL, TAB_ORDER } from "../core/domain/tabs";

export { DEFAULT_TAB, resolveTab, TAB_LABEL, TAB_ORDER } from "../core/domain/tabs";

/**
 * The address of one tab; the default tab needs no parameter at all. A search
 * word travels with it, so switching tabs keeps the search alive.
 */
export function tabHref(tab: VacancyTab, query: string | null = null): string {
  // A tab press drops the tag selection: the bar belongs to the tab it filters.
  return searchHref({ tab, query, filter: EMPTY_TAG_FILTER });
}

/** One tab with its counter, as the tab bar renders it. */
export interface ListedTab {
  tab: VacancyTab;
  label: string;
  count: number;
}

/**
 * Everything the list screen needs, computed once per request.
 *
 * `total` is the live list («Все»), not the number of rows: archived and hidden
 * vacancies are still in the database but saying «938 вакансий» while four of
 * them are archives would be noise.
 */
export interface ListPageState {
  tab: VacancyTab;
  tabs: ListedTab[];
  total: number;
  /** The current tab's own count; `total` is the «Все» count and differs on every other tab. */
  tabCount: number;
  /** The word the owner is searching for, or null when the tab is whole. */
  query: string | null;
  /** How many rows of the current tab match the word and the tags; null when neither is on. */
  matchCount: number | null;
  /** The tags the list is narrowed to; empty when the whole tab shows. */
  filter: TagFilterState;
  /** The filter bar's rows: the tab's tags with their counts, plus a selected tag the tab does not use. */
  tagBar: TagSummary[];
  /** The untagged vacancies of the current tab: the «без тэгов» chip's number. */
  untaggedCount: number;
  /** Finish time of the newest `ok` or `partial` run; null before the first one. */
  lastCompletedAt: string | null;
  /** The crawl in progress, the last run and the automatic-refresh switch. */
  sync: SyncStatus;
  /** The chips of the undo strip, newest first, at most as many as it can expand to. */
  recentActions: ActionChip[];
  vacancies: VacancySummary[];
}

export function buildListPage(
  db: Database.Database,
  rawTab: string | string[] | undefined,
  now: Date = new Date(),
  rawShown?: string | string[],
  rawQuery?: string | string[],
  rawTags?: string | string[],
  rawMode?: string | string[],
): ListPageState {
  const tab = resolveTab(rawTab);
  const query = parseSearchQuery(rawQuery);
  const filter = resolveTagFilter(db, rawTags, rawMode);
  // A filter changes what the list holds, not what the tabs hold: the counters
  // keep their tab sizes, and «Найдено N» is the separate number.
  const tabs = TAB_ORDER.map((name) => ({
    tab: name,
    label: TAB_LABEL[name],
    count: countVacancies(db, name, now),
  }));

  const tabCount = tabs.find((entry) => entry.tab === tab)!.count;
  const narrowed = query !== null || isTagFilterActive(filter);
  const matchCount = narrowed ? countVacancies(db, tab, now, query, filter) : null;
  const shown = resolveShown(rawShown, matchCount ?? tabCount);

  const sync = buildSyncStatus(db, now);
  const tagBar = buildTagBar(db, tab, filter, now);
  // The chip is only drawn when the bar is: a tab with no tagged vacancies
  // hides it, so the count is skipped there.
  const untaggedCount =
    tagBar.length > 0 || filter.mode === "untagged" ? countUntaggedInTab(db, tab, now) : 0;

  return {
    tab,
    tabs,
    query,
    matchCount,
    filter,
    tagBar,
    untaggedCount,
    recentActions: readRecentActions(db, UNDO_CHIPS_EXPANDED),
    total: tabs.find((entry) => entry.tab === "all")!.count,
    tabCount,
    lastCompletedAt: sync.lastCompleted?.finishedAt ?? null,
    sync,
    vacancies: listVacancies(db, tab, now, { limit: shown, offset: 0, search: query, filter }),
  };
}

/**
 * The bar's rows: the tab's own tags with their counts. A selected tag the tab
 * does not use joins them with a zero — a hand-typed or aged address must show
 * what narrows the list, or the empty screen would have nothing to explain it.
 */
function buildTagBar(
  db: Database.Database,
  tab: VacancyTab,
  filter: TagFilterState,
  now: Date,
): TagSummary[] {
  const bar = countTagsInTab(db, tab, now);
  if (filter.ids.length === 0) return bar;

  const present = new Set(bar.map((tag) => tag.id));
  const missing = filter.ids.filter((id) => !present.has(id));
  if (missing.length === 0) return bar;

  const dictionary = new Map(listTags(db).map((tag) => [tag.id, tag]));
  for (const id of missing) {
    const tag = dictionary.get(id);
    if (tag !== undefined) bar.push({ ...tag, count: 0 });
  }
  return sortTags(bar);
}
