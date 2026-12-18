import {
  parseTextScale,
  TEXT_SCALE_DEFAULT,
  TEXT_SCALE_KEY,
} from "../domain/settings";
import type { TagSummary } from "../domain/models";
import type { Repositories } from "../ports/repositories";
import { buildSyncStatus, type SyncStatus } from "./sync-status";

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

export async function buildSidebar(
  repos: Repositories,
  now: Date = new Date(),
): Promise<SidebarState> {
  const savedPercent = await repos.settings.get(TEXT_SCALE_KEY);
  return {
    total: await repos.vacancies.count("all", now),
    sync: await buildSyncStatus(repos, now),
    textScalePercent: parseTextScale(savedPercent) ?? TEXT_SCALE_DEFAULT,
    tags: await repos.tags.list(),
  };
}
