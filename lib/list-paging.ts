/**
 * How many cards the list shows at once and how deep it has grown.
 *
 * The depth lives in the address (`?shown=180`), not in memory: a reload, a
 * mark or a finished crawl renders the page from the server at the same depth
 * instead of throwing the owner back to the top. This module is deliberately
 * free of database and React imports, because the browser-side feed imports it
 * too.
 */

/** One page of cards: about 350 KB of page on the owner's database. */
export const PAGE_SIZE = 60;

/** The most rows one `/api/list` answer may carry, so a hand-typed address cannot ask for everything at once. */
export const MAX_PAGE_SIZE = 200;

/** A whole, positive number, or null when the text is anything else. */
function wholeNumber(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

/**
 * How many cards the first render carries: the depth from the address, never
 * less than one page, never more than the tab holds. Junk — a typo, a repeated
 * value, a fraction — falls back to one page, so a hand-typed address never
 * shows a mystery state.
 */
export function resolveShown(raw: string | string[] | undefined, total: number): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = value === undefined || value === "" ? null : wholeNumber(value);
  const requested = parsed !== null && parsed > 0 ? parsed : PAGE_SIZE;
  const ceiling = Math.max(total, PAGE_SIZE);
  return Math.min(Math.max(requested, PAGE_SIZE), ceiling);
}

/**
 * The row an endless-scroll page starts at. A missing offset is the start; a
 * non-numeric, fractional or negative one is rejected so the route can answer
 * 400 instead of quietly serving the first page again.
 */
export function parseOffset(raw: string | null): number | null {
  if (raw === null || raw === "") return 0;
  const parsed = wholeNumber(raw);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

/**
 * How many rows one endless-scroll request may bring. Missing means one page;
 * anything past the ceiling is clamped rather than refused, because a larger
 * page is a harmless request; junk and zero are rejected.
 */
export function parseLimit(raw: string | null): number | null {
  if (raw === null || raw === "") return PAGE_SIZE;
  const parsed = wholeNumber(raw);
  if (parsed === null || parsed < 1) return null;
  return Math.min(parsed, MAX_PAGE_SIZE);
}
