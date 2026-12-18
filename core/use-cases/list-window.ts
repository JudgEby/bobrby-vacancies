import { parseLimit, parseOffset } from "../domain/list-paging";
import type { VacancySummary } from "../domain/models";
import { parseSearchQuery } from "../domain/search";
import { resolveTab } from "../domain/tabs";
import type { Repositories } from "../ports/repositories";

/** The query-string values one endless-scroll page asks for. */
export interface ListWindowParams {
  tab?: string | string[] | undefined;
  q?: string | string[] | undefined;
  tags?: string | string[] | undefined;
  tagsMode?: string | string[] | undefined;
  offset: string | null;
  limit: string | null;
}

export type ListWindowResult =
  | { ok: true; items: VacancySummary[]; total: number }
  | { ok: false; error: string };

/**
 * One page of the endless scroll: the navigation parameters resolved the same
 * way the list screen resolves them, then a window of rows and the matching
 * count. A junk window is refused before any query runs.
 */
export async function listWindow(
  repos: Repositories,
  params: ListWindowParams,
  now: Date = new Date(),
): Promise<ListWindowResult> {
  const offset = parseOffset(params.offset);
  if (offset === null) return { ok: false, error: "offset must be a whole number" };

  const limit = parseLimit(params.limit);
  if (limit === null) return { ok: false, error: "limit must be a whole number" };

  const tab = resolveTab(params.tab);
  const search = parseSearchQuery(params.q);
  const filter = await repos.vacancies.resolveTagFilter(params.tags, params.tagsMode);
  const items = await repos.vacancies.list(tab, now, { limit, offset, search, filter });
  const total = await repos.vacancies.count(tab, now, search, filter);
  return { ok: true, items, total };
}
