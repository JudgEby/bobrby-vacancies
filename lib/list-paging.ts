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

/**
 * A whole, non-negative decimal number, or null when the text is anything else.
 * Digits only: `0x10`, `1e2` and `+60` are not the address a page writes, and a
 * number past the safe-integer range cannot be bound to SQLite at all.
 */
function wholeNumber(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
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

/**
 * The depth the viewport needs: the smallest whole page covering the lowest
 * visible card, never below one page and never past what the tab holds. The
 * address carries this instead of the deepest point ever read, so a reload at
 * the top renders one page rather than the whole session's scroll.
 */
export function addressDepth(lastVisible: number, total: number): number {
  const pages = Math.ceil(Math.max(lastVisible, 1) / PAGE_SIZE);
  const requested = pages * PAGE_SIZE;
  const ceiling = Math.max(total, PAGE_SIZE);
  return Math.min(requested, ceiling);
}

/**
 * The index of the lowest card whose top is above the fold, or -1 when none is.
 * Cards are laid out in order, so the tops rise and a binary search reads about
 * ten of them instead of every one. `topAt` is a reader, so the feed can hand in
 * `getBoundingClientRect().top` and tests a plain array.
 */
export function lastVisibleIndex(
  count: number,
  topAt: (index: number) => number,
  viewportBottom: number,
): number {
  let low = 0;
  let high = count - 1;
  let found = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (topAt(middle) <= viewportBottom) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** What one answered page means for the list on screen. */
export type PageStep<T> =
  | { kind: "append"; add: T[]; total: number }
  | { kind: "retry"; offset: number; total: number }
  | { kind: "end" };

/**
 * Decides what to do with one answered page.
 *
 * A page is applied as `append` with the rows the list does not show yet. When
 * every row of the window is already on screen the tab either did not change
 * (`end`, the honest bottom) or grew: a crawl writes all its cards in one
 * transaction, so a finished sync can insert a whole page above the window and
 * hand the same rows back. Then the next window is asked for past the growth,
 * and the caller bounds the number of such retries.
 */
export function nextPage<T extends { id: number }>(page: {
  /** Rows currently on screen. */
  shown: T[];
  /** The tab's total as of the previous answer. */
  knownTotal: number;
  /** The offset this page was asked for. */
  offset: number;
  /** Rows the answer brought. */
  items: T[];
  /** The tab's total the answer reports. */
  total: number;
}): PageStep<T> {
  const known = new Set(page.shown.map((row) => row.id));
  const add = page.items.filter((row) => !known.has(row.id));
  if (add.length > 0) return { kind: "append", add, total: page.total };

  const grew = page.total - page.knownTotal;
  if (grew > 0) return { kind: "retry", offset: page.offset + grew, total: page.total };
  return { kind: "end" };
}
