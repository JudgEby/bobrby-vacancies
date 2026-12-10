import type Database from "better-sqlite3";

import {
  countVacancies,
  listVacancies,
  type VacancySummary,
  type VacancyTab,
} from "./repository";
import { readRecentActions, type ActionChip } from "./action-log";
import { UNDO_CHIPS_EXPANDED } from "./undo-strip";
import { resolveShown } from "./list-paging";
import { parseSearchQuery, searchHref } from "./search";
import { buildSyncStatus, type SyncStatus } from "./sync-control";

/** The order the tabs appear in, straight from the design's tab table. */
export const TAB_ORDER: VacancyTab[] = [
  "unmarked",
  "all",
  "new",
  "favorite",
  "responded",
  "archived",
  "hidden",
];

/**
 * The tab `/` opens: live vacancies the owner has not marked yet, so the first
 * screen is the work left to do rather than everything ever collected.
 */
export const DEFAULT_TAB: VacancyTab = "unmarked";

export const TAB_LABEL: Record<VacancyTab, string> = {
  unmarked: "Без метки",
  all: "Все",
  new: "Новые",
  favorite: "Избранное",
  responded: "Ответил",
  archived: "Архивные",
  hidden: "Скрытые",
};

/**
 * The address of one tab; the default tab needs no parameter at all. A search
 * word travels with it, so switching tabs keeps the search alive.
 */
export function tabHref(tab: VacancyTab, query: string | null = null): string {
  return searchHref(tab, query);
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
  /** How many rows of the current tab match `query`; null when nothing is searched. */
  matchCount: number | null;
  /** Finish time of the newest `ok` or `partial` run; null before the first one. */
  lastCompletedAt: string | null;
  /** The crawl in progress, the last run and the automatic-refresh switch. */
  sync: SyncStatus;
  /** The chips of the undo strip, newest first, at most as many as it can expand to. */
  recentActions: ActionChip[];
  vacancies: VacancySummary[];
}

function isVacancyTab(value: string): value is VacancyTab {
  return (TAB_ORDER as string[]).includes(value);
}

/**
 * The tab named by the query string. Anything unexpected — a typo, no value at
 * all, a value repeated twice — lands on «Без метки», which always exists, so a
 * hand-typed address never shows an empty screen with a mystery state.
 */
export function resolveTab(raw: string | string[] | undefined): VacancyTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === "") return DEFAULT_TAB;
  return isVacancyTab(value) ? value : DEFAULT_TAB;
}

export function buildListPage(
  db: Database.Database,
  rawTab: string | string[] | undefined,
  now: Date = new Date(),
  rawShown?: string | string[],
  rawQuery?: string | string[],
): ListPageState {
  const tab = resolveTab(rawTab);
  const query = parseSearchQuery(rawQuery);
  // A search changes what the list holds, not what the tabs hold: the counters
  // keep their tab sizes, and «Найдено N» is the separate number.
  const tabs = TAB_ORDER.map((name) => ({
    tab: name,
    label: TAB_LABEL[name],
    count: countVacancies(db, name, now),
  }));

  const tabCount = tabs.find((entry) => entry.tab === tab)!.count;
  const matchCount = query === null ? null : countVacancies(db, tab, now, query);
  const shown = resolveShown(rawShown, matchCount ?? tabCount);

  const sync = buildSyncStatus(db, now);

  return {
    tab,
    tabs,
    query,
    matchCount,
    recentActions: readRecentActions(db, UNDO_CHIPS_EXPANDED),
    total: tabs.find((entry) => entry.tab === "all")!.count,
    tabCount,
    lastCompletedAt: sync.lastCompleted?.finishedAt ?? null,
    sync,
    vacancies: listVacancies(db, tab, now, { limit: shown, offset: 0, search: query }),
  };
}
