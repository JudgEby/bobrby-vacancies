"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { chipLabel } from "@/lib/action-label";
import type { ActionChip } from "@/lib/action-log";
import { formatPublished } from "@/lib/format";
import { UNDO_CHIPS_EXPANDED, UNDO_CHIPS_FOLDED } from "@/lib/undo-strip";

/** The chips the strip shows in each state; a short list is never padded. */
export function visibleChips(chips: ActionChip[], expanded: boolean): ActionChip[] {
  return chips.slice(0, expanded ? UNDO_CHIPS_EXPANDED : UNDO_CHIPS_FOLDED);
}

/**
 * Whether the fold button leads anywhere. A strip opened while it held four
 * chips can end up with three after two undos, and «Свернуть» would then do
 * nothing at all.
 */
export function canToggle(chips: ActionChip[]): boolean {
  return chips.length > UNDO_CHIPS_FOLDED;
}

/** What a chip names besides the action: the vacancy, or the employer behind it. */
function subjectOf(chip: ActionChip): string {
  if (chip.action !== "status") return chip.company ?? "работодатель";
  return chip.title;
}

/** The chip's whole sentence, shared by the chip itself and the question. */
function chipText(chip: ActionChip): string {
  return `${chipLabel(chip)} · ${subjectOf(chip)}`;
}

/**
 * The owner's last marks, each one undoable. Folded it shows three chips, the
 * newest first; opened it shows up to twelve. A press asks first, in a dialog:
 * undo restores a state the owner has already left, so one stray click on a
 * chip must not do it. A confirmed press is one `POST /api/undo`; on a
 * successful answer the server component re-renders, so the card comes back,
 * the counters follow and the chip itself disappears.
 */
export function UndoPanel({ chips, now }: { chips: ActionChip[]; now: Date }) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [asked, setAsked] = useState<ActionChip | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement | null>(null);

  if (chips.length === 0) return null;

  const shown = visibleChips(chips, expanded);
  const hidden = chips.length - UNDO_CHIPS_FOLDED;

  function ask(chip: ActionChip): void {
    setError(null);
    setAsked(chip);
    dialog.current?.showModal();
  }

  function close(): void {
    dialog.current?.close();
    setAsked(null);
  }

  async function undo(id: number): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/undo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) {
        close();
        setError(
          response.status === 404
            ? "Возможно, действие уже отменено — список обновлён."
            : "Не удалось отменить. Попробуйте ещё раз.",
        );
        return;
      }
      close();
      router.refresh();
    } catch {
      close();
      setError("Не удалось отменить. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="undo-strip" aria-label="Последние действия">
      <p className="undo-title">Последние действия</p>
      <ul className="undo-chips">
        {shown.map((chip) => {
          const text = chipText(chip);
          return (
            <li key={chip.id}>
              <button
                type="button"
                className="undo-chip"
                title={`${text} · ${formatPublished(chip.createdAt, now)}`}
                aria-label={`Отменить: ${text}`}
                onClick={() => ask(chip)}
              >
                {text}
              </button>
            </li>
          );
        })}
      </ul>

      {canToggle(chips) ? (
        <button
          type="button"
          className="undo-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Свернуть" : `Ещё ${hidden}`}
        </button>
      ) : null}

      {error === null ? null : (
        <p className="action-error" role="alert">
          {error}
        </p>
      )}

      <dialog
        ref={dialog}
        className="undo-dialog"
        aria-labelledby="undo-question"
        onClose={() => setAsked(null)}
        onClick={(event) => {
          // A press on the page behind the dialog closes it, like Escape does;
          // a press on the dialog's own padding must not.
          const node = dialog.current;
          if (node === null || event.target !== node) return;
          const rect = node.getBoundingClientRect();
          const inside =
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom;
          if (!inside) close();
        }}
      >
        <h2 id="undo-question" className="undo-dialog-title">
          Отменить действие?
        </h2>
        <p className="undo-dialog-text">
          {asked === null ? "" : chipText(asked)} — вернётся как было.
        </p>
        <div className="undo-dialog-actions">
          <button
            type="button"
            className="action-button"
            disabled={busy}
            onClick={() => asked !== null && void undo(asked.id)}
          >
            Отменить действие
          </button>
          <button type="button" className="undo-dialog-close" disabled={busy} onClick={close}>
            Закрыть
          </button>
        </div>
      </dialog>
    </section>
  );
}
