"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { nextStatus, type StateCommand } from "@/lib/state";
import { leavesTab, type CardChange } from "@/lib/tab-membership";
import type { VacancyStatus, VacancyTab } from "@/lib/repository";

/**
 * The card's goodbye when a press takes it off the tab: the CSS animation in
 * `globals.css` (`.card.is-leaving`, 0.31 s) ends it. This fallback ends it when
 * nothing animates — a reduced-motion system drops the animation, so no event
 * would ever come — and sits a little past the animation so the timer never
 * wins the race on a busy main thread.
 */
const LEAVE_FALLBACK_MS = 380;

/** A beat after the card is gone, before the list closes the gap. */
const LEAVE_SETTLE_MS = 160;

function messageFor(status: number): string {
  if (status === 404) return "Вакансия не найдена — возможно, база обновилась.";
  if (status === 409) return "У этой вакансии нет УНП: скрыть работодателя нельзя.";
  return "Не удалось сохранить. Попробуйте ещё раз.";
}

interface VacancyActionsProps {
  vacancyId: number;
  status: VacancyStatus;
  unp: string | null;
  employerListings: number;
  hiddenByEmployer: boolean;
  /** The tab the card is shown on; without one there is no list to leave. */
  tab?: VacancyTab;
}

/**
 * The card's status buttons and the employer action. Every press is one
 * `POST /api/state`; on a successful answer the server component re-renders, so
 * the counters and the tab a card belongs to follow without the island keeping
 * a second copy of the list. The note lives beside the note text, in
 * `VacancyNote`.
 */
export function VacancyActions({
  vacancyId,
  status,
  unp,
  employerListings,
  hiddenByEmployer,
  tab,
}: VacancyActionsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);

  async function run(command: StateCommand, change: CardChange): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/state", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      if (!response.ok) {
        setError(messageFor(response.status));
        return;
      }
      // The card says goodbye before the list reflows, so the owner sees what
      // the press removed rather than a card that is simply gone.
      if (leavesTab(tab, { status, employerHidden: hiddenByEmployer }, change)) {
        const faded = await fadeOut();
        if (faded) await settle();
      }
      router.refresh();
    } catch {
      setError("Не удалось сохранить. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
  }

  /**
   * Resolves once the card's fade is over. `false` means there was no card at
   * all. The animation plays even where the system asks for reduced motion: the
   * owner chose this one gesture, and `globals.css` keeps it alive on purpose.
   */
  function fadeOut(): Promise<boolean> {
    const card = root.current?.closest("article.card");
    if (!(card instanceof HTMLElement)) return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
      let timer = 0;
      // Only this card's own animation ends the wait: any animation inside the
      // card would otherwise cut the fade short.
      const finish = (event?: AnimationEvent): void => {
        if (event !== undefined && (event.animationName !== "card-leave" || event.target !== card)) {
          return;
        }
        window.clearTimeout(timer);
        card.removeEventListener("animationend", finish);
        resolve(true);
      };
      card.addEventListener("animationend", finish);
      card.classList.add("is-leaving");
      timer = window.setTimeout(finish, LEAVE_FALLBACK_MS);
    });
  }

  /** The beat between the card going and the list closing the gap. */
  function settle(): Promise<void> {
    return new Promise<void>((resolve) => window.setTimeout(resolve, LEAVE_SETTLE_MS));
  }

  const statusButton = (wanted: VacancyStatus, label: string) => {
    const active = status === wanted;
    const next = nextStatus(status, wanted);
    return (
      <button
        type="button"
        className={active ? "action-button is-active" : "action-button"}
        aria-pressed={active}
        disabled={pending}
        onClick={() => void run({ action: "status", id: vacancyId, status: next }, { action: "status", status: next })}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="card-actions" ref={root} data-tab={tab}>
      {statusButton("favorite", "В избранное")}
      {statusButton("responded", "Ответил")}
      {statusButton("hidden", status === "hidden" ? "Вернуть" : "Не интересно")}

      {hiddenByEmployer && unp !== null ? (
        <button
          type="button"
          className="employer-action"
          disabled={pending}
          onClick={() => void run({ action: "unhide-employer", unp }, { action: "unhide-employer" })}
        >
          Вернуть работодателя
        </button>
      ) : unp !== null && employerListings > 0 ? (
        <button
          type="button"
          className="employer-action"
          disabled={pending}
          onClick={() => void run({ action: "hide-employer", id: vacancyId }, { action: "hide-employer" })}
        >
          Скрыть работодателя ({employerListings})
        </button>
      ) : null}

      {error !== null ? (
        <p className="action-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
