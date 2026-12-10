import type { VacancyStatus, VacancyTab } from "./repository";

/** The state a vacancy is left in by the press the owner just made. */
export interface CardState {
  status: VacancyStatus;
  /** The vacancy's employer is hidden, either by its UNP or by its own mark. */
  employerHidden: boolean;
}

/** The presses that can move a card; a note never can, so it is not one of them. */
export type CardChange =
  | { action: "status"; status: VacancyStatus }
  | { action: "hide-employer" }
  | { action: "unhide-employer" };

/** The state a press leaves behind. A status press carries the status it already resolved. */
export function stateAfter(current: CardState, change: CardChange): CardState {
  switch (change.action) {
    case "status":
      return { status: change.status, employerHidden: current.employerHidden };
    case "hide-employer":
      return { status: current.status, employerHidden: true };
    case "unhide-employer":
      return { status: current.status, employerHidden: false };
  }
}

/**
 * Whether a change takes the card off the tab it is shown on, which is the one
 * moment the list owes the owner a visible goodbye. Without a tab — the detail
 * page — there is no list to leave.
 */
export function leavesTab(
  tab: VacancyTab | undefined,
  current: CardState,
  change: CardChange,
): boolean {
  if (tab === undefined) return false;
  return !staysOnTab(tab, stateAfter(current, change));
}

/**
 * Whether a card still belongs to the tab after a change. The three live tabs
 * keep a card until it is marked «не интересно» or its employer is hidden; the
 * two mark tabs keep only their own mark; the archive drops only a hidden card,
 * because its query does not look at employer hides at all.
 *
 * Kept apart from the queries in `repository.ts` so the card's island can ask
 * the same question without pulling SQLite into the browser bundle.
 */
export function staysOnTab(tab: VacancyTab, state: CardState): boolean {
  switch (tab) {
    case "unmarked":
      return state.status === "none" && !state.employerHidden;
    case "all":
    case "new":
      return state.status !== "hidden" && !state.employerHidden;
    case "favorite":
      return state.status === "favorite";
    case "responded":
      return state.status === "responded";
    case "archived":
      return state.status !== "hidden";
    case "hidden":
      return state.status === "hidden" || state.employerHidden;
  }
}
