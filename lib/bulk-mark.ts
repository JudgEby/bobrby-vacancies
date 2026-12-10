import type { VacancyStatus, VacancyTab } from "./repository";
import { leavesTab } from "./tab-membership";

/** The facts a card carries about where it belongs; the batch reads no more. */
export interface MarkableRow {
  id: number;
  status: VacancyStatus;
  hiddenByEmployer: boolean;
}

/**
 * Which picked cards a bulk mark takes off the open tab, and therefore which
 * ones owe the owner a goodbye before the list reflows. The rule is the single
 * card's own (`leavesTab`), asked only about the picked rows: a card nobody
 * picked keeps its place and stays still.
 *
 * Kept apart from the feed and free of React, so the answer is tested without a
 * browser.
 */
export function cardsLeaving(
  rows: readonly MarkableRow[],
  tab: VacancyTab | undefined,
  picked: readonly number[],
  status: VacancyStatus,
): number[] {
  if (tab === undefined) return [];
  const chosen = new Set(picked);
  return rows
    .filter(
      (row) =>
        chosen.has(row.id) &&
        leavesTab(
          tab,
          { status: row.status, employerHidden: row.hiddenByEmployer },
          { action: "status", status },
        ),
    )
    .map((row) => row.id);
}
