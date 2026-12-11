/**
 * Holding the list's place while a server refresh replaces its rows.
 *
 * Next.js 16 scrolls the document to the top when `router.refresh()` has to
 * retry after a native `window.history.replaceState` changed the search params
 * (vercel/next.js#98323). The feed writes its depth into the address exactly
 * that way, so any refresh — a mark, a note, an undo, a finished crawl — can
 * throw the owner back to the top.
 *
 * The workaround remembers the cards at the top of the viewport before the
 * refresh and, once the new rows are in the document, moves the page by the
 * distance the first surviving card travelled. The distance, not the pixel
 * offset: rows above the viewport disappear and appear, and the card the owner
 * was reading must stay where they were reading it.
 *
 * Delete this file together with its call sites when Next stops scrolling a
 * retry (vercel/next.js#98323, fix proposed in #98324).
 */

/** How many cards at the top of the viewport one refresh holds on to. */
export const ANCHOR_LIMIT = 5;

/**
 * How long a memory stays valid: a refresh of the same page has happened well
 * inside this window when the rows arrive, so a memory older than this belongs
 * to a gesture that never completed and must not move a page later.
 */
export const RESTORE_TTL_MS = 2000;

/** A card as it sat when the memory was taken: its id and its top edge. */
export interface ScrollAnchor {
  /** The vacancy's id, the card's `data-vacancy-id`. */
  id: number;
  /** The card's top edge in viewport pixels at the moment of remembering. */
  top: number;
}

/** Where the page was, and which cards marked the spot. */
export interface ScrollMemory {
  anchors: ScrollAnchor[];
  /** The pixel offset, used only when no remembered card survives the refresh. */
  scrollY: number;
  /** The address the memory was taken at, so a tab or search switch drops it. */
  href: string;
  /** When it was taken, in `Date.now()` milliseconds. */
  at: number;
}

/**
 * The index of the first card whose bottom edge is below the fold's top, or -1
 * when every card has scrolled past it. Cards are laid out in order, so the
 * bottoms rise and a binary search reads about ten of them instead of all.
 * `rectAt` is a reader, so the feed hands in `getBoundingClientRect` and tests a
 * plain array.
 */
export function firstVisibleIndex(
  count: number,
  rectAt: (index: number) => { top: number; bottom: number },
  foldTop: number,
): number {
  let low = 0;
  let high = count - 1;
  let found = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (rectAt(middle).bottom > foldTop) {
      found = middle;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return found;
}

/**
 * The anchors to remember: the cards from the top of the viewport downwards,
 * at most `limit`. A shorter list keeps what it has.
 */
export function pickAnchors(
  cards: readonly ScrollAnchor[],
  limit: number = ANCHOR_LIMIT,
): ScrollAnchor[] {
  return cards.slice(0, Math.max(limit, 0));
}

/**
 * How far the page must move for the first remembered card to sit where it sat,
 * or null when none of them is on screen any more. A positive answer means the
 * card moved down (rows appeared above it) and the page must scroll up.
 */
export function restoreShift(
  anchors: readonly ScrollAnchor[],
  topOf: (id: number) => number | null,
): number | null {
  for (const anchor of anchors) {
    const top = topOf(anchor.id);
    if (top !== null) return top - anchor.top;
  }
  return null;
}

/**
 * Whether a memory still describes the page on screen: the same address, and
 * recent enough to belong to the refresh it was taken for.
 */
export function memoryApplies(
  memory: ScrollMemory | null,
  href: string,
  now: number,
  ttlMs: number = RESTORE_TTL_MS,
): boolean {
  if (memory === null) return false;
  if (memory.href !== href) return false;
  return now - memory.at <= ttlMs;
}
