"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { NOTE_MAX_LENGTH, normaliseNote } from "@/lib/state";

import type { KeyboardEvent } from "react";

type NoteState = "idle" | "saving" | "failed";

/** What a failed save tells the owner, by the server's answer. */
function messageFor(status: number): string {
  if (status === 404) return "Вакансия не найдена — возможно, база обновилась.";
  return "Не удалось сохранить. Попробуйте ещё раз.";
}

interface VacancyNoteProps {
  vacancyId: number;
  note: string | null;
  /**
   * `detail` gives the editor more rows, because that page has room; everything
   * else about the block is the same on a card and on the vacancy's own page.
   */
  variant?: "card" | "detail";
}

/**
 * The owner's note on its own, apart from the status buttons: the saved text
 * with an «Изменить» button, or a quiet «добавить заметку» when there is none.
 * A press turns the block into a textarea with «Сохранить» and «Отмена»; only
 * the save button writes, so a half-typed line never lands in the database.
 */
export function VacancyNote({ vacancyId, note, variant = "card" }: VacancyNoteProps) {
  const router = useRouter();
  const [saved, setSaved] = useState(note ?? "");
  const [draft, setDraft] = useState(note ?? "");
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<NoteState>("idle");
  const [error, setError] = useState<string | null>(null);

  const empty = saved === "";

  function startEditing(): void {
    setDraft(saved);
    setState("idle");
    setError(null);
    setEditing(true);
  }

  /** Drops the draft and puts the stored text back. */
  function cancel(): void {
    setDraft(saved);
    setState("idle");
    setError(null);
    setEditing(false);
  }

  async function save(): Promise<void> {
    if (state === "saving") return;
    setState("saving");
    setError(null);
    try {
      const response = await fetch("/api/state", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "note", id: vacancyId, note: normaliseNote(draft) }),
      });
      if (!response.ok) {
        setState("failed");
        setError(messageFor(response.status));
        return;
      }
      // An empty note is stored as none, so the block falls back to its quiet
      // «добавить заметку» state.
      const value = normaliseNote(draft) ?? "";
      setSaved(value);
      setDraft(value);
      setEditing(false);
      setState("idle");
      router.refresh();
    } catch {
      setState("failed");
      setError("Не удалось сохранить. Попробуйте ещё раз.");
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  }

  return (
    <div
      className={empty && !editing ? "card-note is-empty" : "card-note"}
      aria-label="Заметка к вакансии"
      role="group"
    >
      {editing ? (
        <>
          <textarea
            className="note-field"
            aria-label="Заметка к вакансии"
            maxLength={NOTE_MAX_LENGTH}
            rows={variant === "detail" ? 6 : 3}
            value={draft}
            autoFocus
            onChange={(event) => {
              setDraft(event.target.value);
              setState("idle");
            }}
            onKeyDown={onKeyDown}
          />
          <div className="note-editor-actions">
            <button
              type="button"
              className="note-button is-primary"
              disabled={state === "saving"}
              onClick={() => void save()}
            >
              Сохранить
            </button>
            <button
              type="button"
              className="note-button"
              disabled={state === "saving"}
              onClick={cancel}
            >
              Отмена
            </button>
            {state === "idle" ? null : (
              <span className="action-status" aria-live="polite">
                {state === "saving" ? "сохраняю…" : "не сохранено"}
              </span>
            )}
          </div>
          {error === null ? null : (
            <p className="action-error" role="alert">
              {error}
            </p>
          )}
        </>
      ) : empty ? (
        <button type="button" className="note-empty-button" onClick={startEditing}>
          <span aria-hidden="true">+</span> добавить заметку
        </button>
      ) : (
        <>
          <p className="card-note-text">{saved}</p>
          <button type="button" className="note-edit" onClick={startEditing}>
            Изменить
          </button>
        </>
      )}
    </div>
  );
}
