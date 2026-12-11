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
 * Whether two addresses name the same list: the same path, the same tab and the
 * same search word. The depth (`?shown=`) is dropped on purpose — the feed
 * rewrites it while the owner scrolls, and the memory exists to survive exactly
 * that; comparing it whole would throw the memory away on a fast scroll.
 */
export function sameAddress(left: string, right: string): boolean {
  return addressKey(left) === addressKey(right);
}

function addressKey(href: string): string {
  const url = new URL(href, "http://localhost");
  url.searchParams.delete("shown");
  return `${url.pathname}?${url.searchParams.toString()}`;
}

/**
 * Whether a memory still describes the page on screen: the same list, and
 * recent enough to belong to the refresh it was taken for.
 */
export function memoryApplies(
  memory: ScrollMemory | null,
  href: string,
  now: number,
  ttlMs: number = RESTORE_TTL_MS,
): boolean {
  if (memory === null) return false;
  if (!sameAddress(memory.href, href)) return false;
  return now - memory.at <= ttlMs;
}

/** One card as the document reports it while the memory is being taken. */
export interface CardRect {
  id: number;
  top: number;
  bottom: number;
  /** The card is playing its goodbye: it is about to leave the list. */
  leaving: boolean;
}

/**
 * The anchors taken from the cards on screen: leaving cards are ignored, the
 * search starts at the first card still below the fold, and at most `limit`
 * cards are kept in reading order.
 */
export function collectAnchors(
  cards: readonly CardRect[],
  foldTop: number,
  limit: number = ANCHOR_LIMIT,
): ScrollAnchor[] {
  const standing = cards.filter((card) => !card.leaving);
  if (standing.length === 0) return [];
  const index = firstVisibleIndex(standing.length, (position) => standing[position], foldTop);
  if (index < 0) return [];
  return pickAnchors(
    standing.slice(index).map((card) => ({ id: card.id, top: card.top })),
    limit,
  );
}

/**
 * The card's top edge in viewport pixels, or null when it is not in the list.
 * The selector is built from a number, so it needs no escaping.
 */
export function cardTop(section: HTMLElement | null, id: number): number | null {
  if (section === null) return null;
  const card = section.querySelector(`[data-vacancy-id="${id}"]`) as HTMLElement | null;
  if (card === null) return null;
  return card.getBoundingClientRect().top;
}

/**
 * Reads the list on screen into a memory. Null outside the browser and when
 * there is no list: there is nothing to hold on to then.
 */
export function captureScroll(
  section: HTMLElement | null,
  now: number = Date.now(),
): ScrollMemory | null {
  if (section === null || typeof window === "undefined") return null;

  const cards: CardRect[] = [];
  for (const child of Array.from(section.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const id = Number(child.getAttribute("data-vacancy-id") ?? "");
    if (!Number.isInteger(id) || id <= 0) continue;
    const rect = child.getBoundingClientRect();
    cards.push({
      id,
      top: rect.top,
      bottom: rect.bottom,
      leaving: child.classList.contains("is-leaving"),
    });
  }

  return {
    anchors: collectAnchors(cards, 0),
    scrollY: window.scrollY,
    href: window.location.href,
    at: now,
  };
}

/** The list on screen: the one `.cards` section the feed renders. */
export function listSection(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>("section.cards");
}

/**
 * The memory of the refresh in flight. There is one list per page, so one
 * memory: the island that starts the refresh saves it here and the feed takes
 * it back when the new rows arrive.
 */
let pending: ScrollMemory | null = null;

/** A restore is on its way: the page is briefly at the top, so the address is not measured. */
let restoring = false;

/**
 * Saves the place before a server refresh. Every island calls this right before
 * its `router.refresh()`.
 */
export function rememberScroll(section: HTMLElement | null = listSection()): void {
  pending = captureScroll(section);
}

/**
 * Whether a restore is scheduled but not applied yet. The feed's depth writing
 * reads this: between Next.js's scroll to the top and the restore, the viewport
 * sits at the top and would write a shallower `?shown=` than the list holds.
 */
export function isRestoring(): boolean {
  return restoring;
}

/**
 * Puts the page back after a refresh replaced the rows, and forgets the memory.
 *
 * The restore waits one animation frame: Next.js scrolls the document inside
 * the commit's layout effects (vercel/next.js#98323), so a write in the same
 * pass would be overwritten. A frame later the position is ours to set.
 */
export function restoreScroll(section: HTMLElement | null): void {
  const saved = pending;
  pending = null;
  if (saved === null || typeof window === "undefined") return;
  if (!memoryApplies(saved, window.location.href, Date.now())) return;

  restoring = true;
  requestAnimationFrame(() => {
    restoring = false;
    // Another screen was reached in the meantime: nothing to put back here.
    if (section === null || !section.isConnected) return;
    applyScroll(saved, section);
  });
}

/**
 * Puts the page back where the memory was taken: the first remembered card
 * returns to its old top edge. When none of them survived — the owner marked
 * every card they were looking at — the old pixel offset is the closest honest
 * place, and the browser clamps it to the shorter document.
 */
export function applyScroll(memory: ScrollMemory, section: HTMLElement | null): void {
  if (typeof window === "undefined") return;

  const shift = restoreShift(memory.anchors, (id) => cardTop(section, id));
  if (shift === null) {
    window.scrollTo(0, memory.scrollY);
    return;
  }
  if (shift !== 0) window.scrollBy(0, shift);
}
