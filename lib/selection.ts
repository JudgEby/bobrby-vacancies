/**
 * Which cards the owner has picked on the list, and the anchor a Shift press
 * measures its range from.
 *
 * Pure on purpose: the list's island keeps the state, this module decides it,
 * and the rules are tested without a browser — the test environment has no DOM.
 */

/**
 * How long a card ignores a second toggle after it was toggled by a sweep. The
 * pointer passes over a card more than once while the right button is held, so
 * an unpicked card would flicker in and out without this window.
 */
export const SWEEP_GUARD_MS = 200;

export interface SelectionState {
  /** The picked vacancies, by id. */
  ids: ReadonlySet<number>;
  /** The card the next Shift press measures its range from. */
  anchor: number | null;
}

export function emptySelection(): SelectionState {
  return { ids: new Set(), anchor: null };
}

/**
 * Picks a card, or unpicks it when it is already picked. A press always moves
 * the anchor: the next Shift range starts where the owner last pressed.
 */
export function toggleCard(state: SelectionState, id: number): SelectionState {
  const ids = new Set(state.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id };
}

/**
 * Picks every card between the anchor and the pressed one, both included. Like
 * a file manager, the range replaces the earlier selection rather than adding
 * to it, and a second Shift press measures from the same anchor.
 *
 * A press before any card was touched, or an anchor that has left the list
 * (a page was reloaded deeper), picks just the pressed card.
 */
export function selectRange(
  state: SelectionState,
  order: readonly number[],
  id: number,
): SelectionState {
  const anchorIndex = state.anchor === null ? -1 : order.indexOf(state.anchor);
  const targetIndex = order.indexOf(id);
  if (anchorIndex < 0 || targetIndex < 0) {
    return { ids: new Set([id]), anchor: id };
  }

  const from = Math.min(anchorIndex, targetIndex);
  const to = Math.max(anchorIndex, targetIndex);
  return { ids: new Set(order.slice(from, to + 1)), anchor: state.anchor };
}

export function clearSelection(state: SelectionState): SelectionState {
  if (state.ids.size === 0 && state.anchor === null) return state;
  return emptySelection();
}

/**
 * Whether a card may be toggled now, given when it was last toggled. `undefined`
 * means it never was.
 */
export function sweepApplies(lastToggleAt: number | undefined, now: number): boolean {
  return lastToggleAt === undefined || now - lastToggleAt >= SWEEP_GUARD_MS;
}

/**
 * Whether the right button is still down during a pointer move. A press
 * released outside the window never reaches `pointerup` on the page, so the
 * sweep reads the button state the pointer event carries and ends itself.
 */
export function sweepHeld(buttons: number): boolean {
  return (buttons & 2) !== 0;
}

/**
 * Drops the picks whose cards are no longer in the list — a mark, a crawl or a
 * batch can take a picked card away. The same object comes back while nothing
 * was dropped, so a caller may compare by identity and skip a render.
 */
export function pruneSelection(
  state: SelectionState,
  present: ReadonlySet<number>,
): SelectionState {
  let dropped = false;
  const ids = new Set<number>();
  for (const id of state.ids) {
    if (present.has(id)) ids.add(id);
    else dropped = true;
  }
  const anchor = state.anchor !== null && present.has(state.anchor) ? state.anchor : null;
  if (!dropped && anchor === state.anchor) return state;
  return { ids, anchor };
}
