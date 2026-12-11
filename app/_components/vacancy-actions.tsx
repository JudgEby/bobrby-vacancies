"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { NOTE_MAX_LENGTH, nextStatus, normaliseNote, type StateCommand } from "@/lib/state";
import { rememberScroll } from "@/lib/scroll-anchor";
import { leavesTab, type CardChange } from "@/lib/tab-membership";
import type { VacancyStatus, VacancyTab } from "@/lib/repository";

/** How long typing pauses before the note saves itself. */
const NOTE_SAVE_DELAY_MS = 800;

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

type NoteState = "idle" | "saving" | "saved" | "failed";

function messageFor(status: number): string {
  if (status === 404) return "Вакансия не найдена — возможно, база обновилась.";
  if (status === 409) return "У этой вакансии нет УНП: скрыть работодателя нельзя.";
  return "Не удалось сохранить. Попробуйте ещё раз.";
}

interface VacancyActionsProps {
  vacancyId: number;
  status: VacancyStatus;
  note: string | null;
  unp: string | null;
  employerListings: number;
  hiddenByEmployer: boolean;
  /**
   * `card` puts the note behind a press, to keep the list short; `detail` shows
   * the editor open from the first render, because that page is where the note
   * is meant to be written.
   */
  variant?: "card" | "detail";
  /** The tab the card is shown on; without one there is no list to leave. */
  tab?: VacancyTab;
}

/**
 * The card's buttons and its note. Every press is one `POST /api/state`; on a
 * successful answer the server component re-renders, so the counters, the tab a
 * card belongs to and the saved note all follow without the island keeping a
 * second copy of the list.
 */
export function VacancyActions({
  vacancyId,
  status,
  note,
  unp,
  employerListings,
  hiddenByEmployer,
  variant = "card",
  tab,
}: VacancyActionsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);

  const [saved, setSaved] = useState(note ?? "");
  const savedRef = useRef(saved);
  const [draft, setDraft] = useState(note ?? "");
  const [noteState, setNoteState] = useState<NoteState>("idle");
  const [open, setOpen] = useState(variant === "detail");
  const inFlight = useRef(false);
  const queued = useRef<string | null>(null);

  const send = useCallback(async (command: StateCommand): Promise<Response> => {
    return fetch("/api/state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(command),
    });
  }, []);

  async function run(command: StateCommand, change: CardChange): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await send(command);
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
      // The refresh may scroll the document to the top (vercel/next.js#98323);
      // the feed puts the page back where the owner was reading.
      rememberScroll();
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

  /**
   * Saves the note. Only one request is on the wire at a time; a keystroke that
   * lands while the previous save runs is kept and saved right after it, so the
   * last thing typed is always the last thing stored.
   */
  const saveNote = useCallback(
    async (text: string): Promise<void> => {
      const value = normaliseNote(text);
      if ((value ?? "") === savedRef.current) return;
      if (inFlight.current) {
        queued.current = text;
        return;
      }

      inFlight.current = true;
      setNoteState("saving");
      setError(null);
      try {
        const response = await send({ action: "note", id: vacancyId, note: value });
        if (response.ok) {
          savedRef.current = value ?? "";
          setSaved(value ?? "");
          setNoteState("saved");
          // The refresh may scroll the document to the top (vercel/next.js#98323).
          rememberScroll();
          router.refresh();
        } else {
          setNoteState("failed");
          setError(messageFor(response.status));
        }
      } catch {
        setNoteState("failed");
        setError("Не удалось сохранить. Попробуйте ещё раз.");
      } finally {
        inFlight.current = false;
        const next = queued.current;
        queued.current = null;
        if (next !== null) void saveNote(next);
      }
    },
    [router, send, vacancyId],
  );

  // Saving follows a pause in typing, not each keystroke.
  useEffect(() => {
    if (normaliseNote(draft) === normaliseNote(saved)) return;
    const timer = setTimeout(() => void saveNote(draft), NOTE_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, saved, saveNote]);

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

  const noteLabel = saved === "" ? "Заметка" : "Изменить заметку";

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

      {variant === "detail" ? null : (
        <button
          type="button"
          className="action-button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {noteLabel}
        </button>
      )}

      {open ? (
        <textarea
          className="note-field"
          aria-label="Заметка к вакансии"
          maxLength={NOTE_MAX_LENGTH}
          rows={variant === "detail" ? 6 : 3}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setNoteState("idle");
          }}
          onBlur={() => void saveNote(draft)}
        />
      ) : null}

      {open && noteState !== "idle" ? (
        <span className="action-status" aria-live="polite">
          {noteState === "saving" ? "сохраняю…" : noteState === "saved" ? "сохранено" : "не сохранено"}
        </span>
      ) : null}

      {error !== null ? (
        <p className="action-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
