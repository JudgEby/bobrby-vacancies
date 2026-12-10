import type { VacancyTab } from "./repository";

/**
 * The search field's text, capped so a hand-typed address cannot carry an
 * unbounded string into every query and every link.
 */
export const SEARCH_MAX_LENGTH = 100;

/**
 * How long typing pauses before the list is searched. The database is local,
 * but a request per keystroke would still re-render the page a dozen times for
 * one word.
 */
export const SEARCH_DELAY_MS = 300;

/**
 * The tab `/` opens. It mirrors `DEFAULT_TAB` in `list-page.ts`, which cannot be
 * imported here: a browser island loads this module, and `list-page.ts` reaches
 * SQLite through `repository.ts`. A test keeps the two in step.
 */
const DEFAULT_TAB: VacancyTab = "unmarked";

/**
 * What a search compares: lower case, `ё` written as `е`, every run of
 * whitespace as one space. SQLite's own `lower()` folds ASCII only, so the
 * folding happens here, in code both sides of a query can share.
 */
export function normaliseSearchText(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

/**
 * The search word from the address: trimmed, inner spaces collapsed, capped.
 * A missing value and blank text both mean "no search", so a cleared field and
 * a hand-typed `?q=` behave the same way.
 */
export function parseSearchQuery(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed === "") return null;
  return trimmed.slice(0, SEARCH_MAX_LENGTH);
}

/** The fields a search looks at; notes, phones and e-mails are not among them. */
export interface SearchableVacancy {
  title: string;
  company: string | null;
  contactName: string | null;
  descriptionText: string;
}

/**
 * Whether one vacancy contains the search word in any of the four fields. The
 * word matches anywhere inside a field, so «грузчик» finds «грузчики» and
 * «погрузчик»; case, `ё` and spacing are folded by `normaliseSearchText`.
 */
export function matchesQuery(row: SearchableVacancy, query: string): boolean {
  const needle = normaliseSearchText(query);
  if (needle === "") return false;
  return [row.title, row.company ?? "", row.contactName ?? "", row.descriptionText].some(
    (field) => normaliseSearchText(field).includes(needle),
  );
}

/**
 * The address of a list view. Shared by every link and by the feed's rewrite,
 * so the tab and the search word travel together like they do in the page.
 */
export function listAddressParams(tab: VacancyTab, query: string | null): URLSearchParams {
  const params = new URLSearchParams();
  if (tab !== DEFAULT_TAB) params.set("tab", tab);
  if (query !== null && query !== "") params.set("q", query);
  return params;
}

/** `/` when the address names neither a tab nor a search; a query string otherwise. */
export function searchHref(tab: VacancyTab, query: string | null): string {
  const text = listAddressParams(tab, query).toString();
  return text === "" ? "/" : `/?${text}`;
}

/** The address of the list at a scroll depth, which the feed rewrites as the owner scrolls. */
export function depthHref(tab: VacancyTab, query: string | null, shown: number): string {
  const params = listAddressParams(tab, query);
  params.set("shown", String(shown));
  return `/?${params}`;
}

/** One endless-scroll request: the tab is always named, and the word only when there is one. */
export function listApiParams(
  tab: VacancyTab,
  query: string | null,
  offset: number,
  limit: number,
): URLSearchParams {
  const params = new URLSearchParams({
    tab,
    offset: String(offset),
    limit: String(limit),
  });
  if (query !== null && query !== "") params.set("q", query);
  return params;
}

/**
 * The address a typed word should open, or null when the list already shows it.
 * The comparison is against the live address, not against the last one this
 * search box built: the browser's back and forward buttons move the list
 * without the box knowing, and a stale memory would make Enter dead.
 */
export function searchTarget(
  tab: VacancyTab,
  text: string,
  currentHref: string,
): string | null {
  const href = searchHref(tab, parseSearchQuery(text));
  return href === currentHref ? null : href;
}
