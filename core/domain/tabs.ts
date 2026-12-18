import type { VacancyTab } from "./models";

/** The order the tabs appear in, straight from the design's tab table. */
export const TAB_ORDER: VacancyTab[] = [
  "unmarked",
  "all",
  "new",
  "favorite",
  "responded",
  "archived",
  "hidden",
];

/**
 * The tab `/` opens: live vacancies the owner has not marked yet, so the first
 * screen is the work left to do rather than everything ever collected.
 */
export const DEFAULT_TAB: VacancyTab = "unmarked";

export const TAB_LABEL: Record<VacancyTab, string> = {
  unmarked: "Без метки",
  all: "Все",
  new: "Новые",
  favorite: "Избранное",
  responded: "Ответил",
  archived: "Архивные",
  hidden: "Скрытые",
};

function isVacancyTab(value: string): value is VacancyTab {
  return (TAB_ORDER as string[]).includes(value);
}

/**
 * The tab named by the query string. Anything unexpected — a typo, no value at
 * all, a value repeated twice — lands on «Без метки», which always exists, so a
 * hand-typed address never shows an empty screen with a mystery state.
 */
export function resolveTab(raw: string | string[] | undefined): VacancyTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === "") return DEFAULT_TAB;
  return isVacancyTab(value) ? value : DEFAULT_TAB;
}
