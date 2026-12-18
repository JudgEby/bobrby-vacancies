"use client";

import { useEffect, useId, useRef } from "react";

import type { UpdateState } from "@/lib/update-types";
import { updateView } from "@/lib/update-view";

export interface UpdateDialogProps {
  /** Whether the question is on the screen. The dialog opens with `showModal`. */
  open: boolean;
  state: UpdateState;
  onInstall: () => void;
  onRetryCheck: () => void;
  onCancelDownload: () => void;
  onClose: () => void;
}

/**
 * The modal window of the in-app updater: a native `<dialog>` in the same
 * shape as `ConfirmDialog`, with plain-language text from `updateView`.
 *
 * The dialog cannot be dismissed while the helper is being started (the app
 * is about to close), and Escape or a backdrop click during a download cancels
 * the download instead of silently closing the window while bytes keep
 * arriving. Everything is plain text: release notes render as written, never
 * as HTML.
 */
export function UpdateDialog({
  open,
  state,
  onInstall,
  onRetryCheck,
  onCancelDownload,
  onClose,
}: UpdateDialogProps) {
  const view = updateView(state);
  const dialog = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  const cannotClose = view.close === null;
  const cancelAction = view.close?.action === "cancel-download";

  return (
    <dialog
      ref={dialog}
      className="undo-dialog update-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        if (cannotClose) {
          event.preventDefault();
          return;
        }
        if (cancelAction) {
          event.preventDefault();
          onCancelDownload();
        }
      }}
      onClick={(event) => {
        // A press on the page behind the dialog closes it, like Escape does;
        // a press on the dialog's own padding must not.
        const node = dialog.current;
        if (node === null || event.target !== node) return;
        if (cannotClose || cancelAction) return;
        const rect = node.getBoundingClientRect();
        const inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        if (!inside) onClose();
      }}
    >
      <h2 id={titleId} className="undo-dialog-title">
        {view.title}
      </h2>
      {view.versions !== null && <p className="update-dialog-versions">{view.versions}</p>}
      <p className="undo-dialog-text update-dialog-text">{view.message}</p>
      {view.notes !== null && <div className="update-dialog-notes">{view.notes}</div>}
      {view.progress !== null && (
        <progress
          className="update-dialog-progress"
          max={1}
          value={view.progress}
          aria-label="Ход загрузки"
        />
      )}
      {view.progressText !== null && (
        <p className="update-dialog-progress-text">{view.progressText}</p>
      )}
      {!cannotClose && (view.confirm !== null || view.close !== null) && (
        <div className="undo-dialog-actions">
          {view.confirm !== null && (
            <button
              type="button"
              className="update-dialog-action"
              disabled={view.busy}
              onClick={() => {
                if (view.confirm?.kind === "install") onInstall();
                else onRetryCheck();
              }}
            >
              {view.confirm.label}
            </button>
          )}
          {view.close !== null && (
            <button
              type="button"
              className="update-dialog-close"
              onClick={() => {
                if (view.close?.action === "cancel-download") onCancelDownload();
                else onClose();
              }}
            >
              {view.close.label}
            </button>
          )}
        </div>
      )}
    </dialog>
  );
}
