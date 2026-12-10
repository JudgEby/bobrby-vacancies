import type Database from "better-sqlite3";

import {
  countVacancies,
  listVacancies,
  type VacancySummary,
  type VacancyTab,
} from "./repository";
import { resolveShown } from "./list-paging";
import { buildSyncStatus, type SyncStatus } from "./sync-control";

/** The order the tabs appear in, straight from the design's tab table. */
export const TAB_ORDER: VacancyTab[] = [
  "all",
  "new",
  "favorite",
  "responded",
  "archived",
  "hidden",
];

export const TAB_LABEL: Record<VacancyTab, string> = {
  all: "Все",
  new: "Новые",
  favorite: "Избранное",
  responded: "Ответил",
  archived: "Архивные",
  hidden: "Скрытые",
};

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
  /** How many cards this render carries: the endless scroll's starting depth. */
  shown: number;
  /** Rows exist behind `shown`, so the browser may ask for the next page. */
  hasMore: boolean;
  /** Finish time of the newest `ok` or `partial` run; null before the first one. */
  lastCompletedAt: string | null;
  /** The crawl in progress, the last run and the automatic-refresh switch. */
  sync: SyncStatus;
  vacancies: VacancySummary[];
}

function isVacancyTab(value: string): value is VacancyTab {
  return (TAB_ORDER as string[]).includes(value);
}

/**
 * The tab named by the query string. Anything unexpected — a typo, no value at
 * all, a value repeated twice — lands on «Все», which always exists, so a
 * hand-typed address never shows an empty screen with a mystery state.
 */
export function resolveTab(raw: string | string[] | undefined): VacancyTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === "") return "all";
  return isVacancyTab(value) ? value : "all";
}

export function buildListPage(
  db: Database.Database,
  rawTab: string | string[] | undefined,
  now: Date = new Date(),
  rawShown?: string | string[],
): ListPageState {
  const tab = resolveTab(rawTab);
  const tabs = TAB_ORDER.map((name) => ({
    tab: name,
    label: TAB_LABEL[name],
    count: countVacancies(db, name, now),
  }));

  const tabCount = tabs.find((entry) => entry.tab === tab)!.count;
  const shown = resolveShown(rawShown, tabCount);

  const sync = buildSyncStatus(db, now);

  return {
    tab,
    tabs,
    total: tabs[0].count,
    tabCount,
    shown,
    hasMore: shown < tabCount,
    lastCompletedAt: sync.lastCompleted?.finishedAt ?? null,
    sync,
    vacancies: listVacancies(db, tab, now, { limit: shown, offset: 0 }),
  };
}
