"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { NOTE_MAX_LENGTH, nextStatus, normaliseNote, type StateCommand } from "@/lib/state";
import type { VacancyStatus } from "@/lib/repository";

/** How long typing pauses before the note saves itself. */
const NOTE_SAVE_DELAY_MS = 800;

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
}: VacancyActionsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function run(command: StateCommand): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const response = await send(command);
      if (response.ok) router.refresh();
      else setError(messageFor(response.status));
    } catch {
      setError("Не удалось сохранить. Попробуйте ещё раз.");
    } finally {
      setPending(false);
    }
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
    return (
      <button
        type="button"
        className={active ? "action-button is-active" : "action-button"}
        aria-pressed={active}
        disabled={pending}
        onClick={() => void run({ action: "status", id: vacancyId, status: nextStatus(status, wanted) })}
      >
        {label}
      </button>
    );
  };

  const noteLabel = saved === "" ? "Заметка" : "Изменить заметку";

  return (
    <div className="card-actions">
      {statusButton("favorite", "В избранное")}
      {statusButton("responded", "Ответил")}
      {statusButton("hidden", status === "hidden" ? "Вернуть" : "Не интересно")}

      {hiddenByEmployer && unp !== null ? (
        <button
          type="button"
          className="employer-action"
          disabled={pending}
          onClick={() => void run({ action: "unhide-employer", unp })}
        >
          Вернуть работодателя
        </button>
      ) : unp !== null && employerListings > 0 ? (
        <button
          type="button"
          className="employer-action"
          disabled={pending}
          onClick={() => void run({ action: "hide-employer", id: vacancyId })}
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
