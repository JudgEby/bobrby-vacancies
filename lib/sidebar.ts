import type Database from "better-sqlite3";

import { countVacancies } from "./repository";
import { getTextScalePercent } from "./settings";
import { buildSyncStatus, type SyncStatus } from "./sync-control";

/**
 * Everything the sidebar shows, read once per request by the root layout.
 *
 * `total` is the live list, the same number the old header printed: archived
 * and hidden vacancies are still in the base but not part of «880 вакансий».
 */
export interface SidebarState {
  total: number;
  sync: SyncStatus;
  textScalePercent: number;
}

export function buildSidebar(db: Database.Database, now: Date = new Date()): SidebarState {
  return {
    total: countVacancies(db, "all", now),
    sync: buildSyncStatus(db, now),
    textScalePercent: getTextScalePercent(db),
  };
}
