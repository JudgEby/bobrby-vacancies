"use client";

import { useEffect, useId, useRef } from "react";

export interface ConfirmDialogProps {
  /** Whether the question is on the screen. The dialog opens with `showModal`. */
  open: boolean;
  /** The question itself, as the dialog's heading. */
  title: string;
  /** One sentence about what the confirmed press will do. */
  text: string;
  confirmLabel: string;
  /** The way out; «Отмена» unless a screen words it differently. */
  cancelLabel?: string;
  /** A request is on its way: both buttons are disabled. */
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * The question a press asks before it changes anything: a native `<dialog>`, so
 * Escape and the backdrop behave the way the platform expects. Every such
 * question on the list is one of these, which keeps the wording and the shape
 * of the window in one place.
 */
export function ConfirmDialog({
  open,
  title,
  text,
  confirmLabel,
  cancelLabel = "Отмена",
  busy = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  // Two dialogs can be mounted at once — the undo strip's and the bulk bar's —
  // so the heading id must be unique or one dialog would name the other.
  const questionId = useId();

  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className="undo-dialog"
      aria-labelledby={questionId}
      onClose={onClose}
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
        if (!inside) onClose();
      }}
    >
      <h2 id={questionId} className="undo-dialog-title">
        {title}
      </h2>
      <p className="undo-dialog-text">{text}</p>
      <div className="undo-dialog-actions">
        <button type="button" className="action-button" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" className="undo-dialog-close" disabled={busy} onClick={onClose}>
          {cancelLabel}
        </button>
      </div>
    </dialog>
  );
}
