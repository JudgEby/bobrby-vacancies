"use client";

import { useState } from "react";

import { pluralVacancies } from "@/lib/format";
import type { VacancyStatus } from "@/lib/repository";

import { ConfirmDialog } from "./confirm-dialog";

/** The action a button stands for: a status to write, or dropping the picks. */
export type BulkKey = VacancyStatus | "clear";

/**
 * Picks the Russian verb form for a count: «1 вакансия получит», «2 вакансии
 * получат», «12 вакансий получат». Kept beside `pluralVacancies` so every
 * sentence on this bar stays grammatical for any number of cards.
 */
function verb(count: number, one: string, few: string, many: string): string {
  const tail = Math.abs(count) % 100;
  const last = tail % 10;
  if (tail >= 11 && tail <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

interface BulkAction {
  key: BulkKey;
  label: string;
  title: string;
  confirm: string;
  text: (count: number) => string;
}

const ACTIONS: BulkAction[] = [
  {
    key: "hidden",
    label: "Не интересно",
    title: "Не интересно?",
    confirm: "Не интересно",
    text: (count) =>
      `${pluralVacancies(count)} ${verb(count, "получит", "получат", "получат")} метку «не интересно» ` +
      `и ${verb(count, "уйдёт", "уйдут", "уйдут")} с этой вкладки.`,
  },
  {
    key: "favorite",
    label: "В избранное",
    title: "В избранное?",
    confirm: "В избранное",
    text: (count) =>
      `${pluralVacancies(count)} ${verb(count, "получит", "получат", "получат")} метку «в избранном».`,
  },
  {
    key: "responded",
    label: "В Ответил",
    title: "Ответил?",
    confirm: "Ответил",
    text: (count) =>
      `${pluralVacancies(count)} ${verb(count, "получит", "получат", "получат")} метку «ответил».`,
  },
  {
    key: "none",
    label: "Снять метку",
    title: "Снять метку?",
    confirm: "Снять метку",
    text: (count) =>
      `${pluralVacancies(count)} ${verb(count, "лишится", "лишатся", "лишатся")} отметки.`,
  },
  {
    key: "clear",
    label: "Снять выделение",
    title: "Снять выделение?",
    confirm: "Снять выделение",
    text: (count) =>
      `${pluralVacancies(count)} ${verb(count, "выйдет", "выйдут", "выйдут")} из выделения. ` +
      "Метки не меняются.",
  },
];

/**
 * The question one button asks, as a pure value: what the dialog is titled, the
 * sentence about the picked cards, and the label of the confirming button.
 * Exported so the wording is tested without a browser — the dialog itself is
 * closed until a press, so its text is not in the static markup.
 */
export function bulkQuestion(
  key: BulkKey,
  count: number,
): { title: string; text: string; confirm: string } {
  const action = ACTIONS.find((item) => item.key === key);
  if (action === undefined) return { title: "", text: "", confirm: "" };
  return { title: action.title, text: action.text(count), confirm: action.confirm };
}

export interface BulkBarProps {
  /** How many cards are picked. */
  count: number;
  /** A request is on its way; every button is disabled. */
  busy: boolean;
  /** A Russian line under the bar when the last press failed. */
  error: string | null;
  onApply: (status: VacancyStatus) => void;
  onClear: () => void;
}

/**
 * The bar of bulk actions, fixed at the bottom of the window while anything is
 * picked. It owns only the question it asks; the list owns the picks and the
 * request, and tells this island how many cards there are and whether a press
 * is still in flight.
 */
export function BulkBar({ count, busy, error, onApply, onClear }: BulkBarProps) {
  const [asked, setAsked] = useState<BulkKey | null>(null);
  const action = asked === null ? { title: "", text: "", confirm: "" } : bulkQuestion(asked, count);

  function confirm(): void {
    if (asked === "clear") onClear();
    else if (asked !== null) onApply(asked);
    setAsked(null);
  }

  return (
    <>
      <div className="bulk-bar-spacer" />
      <section className="bulk-bar" aria-label="Действия с выделенными вакансиями">
        <p className="bulk-bar-count">Выбрано: {count}</p>
        <div className="bulk-bar-actions">
          {ACTIONS.map((item) => (
            <button
              key={item.key}
              type="button"
              className="action-button"
              disabled={busy}
              onClick={() => setAsked(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {error === null ? null : (
          <p className="bulk-bar-error" role="alert">
            {error}
          </p>
        )}
      </section>

      <ConfirmDialog
        open={asked !== null}
        title={action.title}
        text={action.text}
        confirmLabel={action.confirm}
        busy={busy}
        onConfirm={confirm}
        onClose={() => setAsked(null)}
      />
    </>
  );
}
