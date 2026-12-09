import type Database from "better-sqlite3";

import {
  countVacancies,
  listVacancies,
  type VacancySummary,
  type VacancyTab,
} from "./repository";
import { getCurrentSyncRun, getLastCompletedSyncRun, getLastSyncRun, type SyncRun } from "./sync-runs";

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
  /** Finish time of the newest `ok` or `partial` run; null before the first one. */
  lastCompletedAt: string | null;
  /** A crawl holding the lock right now, for the progress line. */
  currentRun: SyncRun | null;
  /** The newest run, when it failed: the error text and when it happened. */
  failure: { finishedAt: string | null; error: string } | null;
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
): ListPageState {
  const tab = resolveTab(rawTab);
  const tabs = TAB_ORDER.map((name) => ({
    tab: name,
    label: TAB_LABEL[name],
    count: countVacancies(db, name, now),
  }));

  const newest = getLastSyncRun(db);
  const failure =
    newest !== null && newest.status === "failed"
      ? { finishedAt: newest.finishedAt, error: newest.error ?? "сбор не назвал причину" }
      : null;

  return {
    tab,
    tabs,
    total: tabs[0].count,
    lastCompletedAt: getLastCompletedSyncRun(db)?.finishedAt ?? null,
    currentRun: getCurrentSyncRun(db),
    failure,
    vacancies: listVacancies(db, tab, now),
  };
}
