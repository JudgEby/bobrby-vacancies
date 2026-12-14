import type Database from "better-sqlite3";

import { countVacancies, listTags, type TagSummary } from "./repository";
import { getTextScalePercent } from "./settings";
import { buildSyncStatus, type SyncStatus } from "./sync-control";

/**
 * Everything the sidebar shows, read once per request by the root layout.
 *
 * `total` is the live list, the same number the old header printed: archived
 * and hidden vacancies are still in the base but not part of «880 вакансий».
 * `tags` is the dictionary, alphabetical, with the number of vacancies each tag
 * carries — read here rather than fetched in the browser, so a change made
 * anywhere on the page arrives with the refresh that follows it.
 */
export interface SidebarState {
  total: number;
  sync: SyncStatus;
  textScalePercent: number;
  tags: TagSummary[];
}

export function buildSidebar(db: Database.Database, now: Date = new Date()): SidebarState {
  return {
    total: countVacancies(db, "all", now),
    sync: buildSyncStatus(db, now),
    textScalePercent: getTextScalePercent(db),
    tags: listTags(db),
  };
}
