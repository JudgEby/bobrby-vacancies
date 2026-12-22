"use client";

import { useEffect, useId, useRef } from "react";

import { keepDialogOpen } from "@/app/_ui/escape";

export interface FirstRunDialogProps {
  /** The owner chose to start the first crawl now. */
  onUpdate: () => void;
  /** The owner chose to sync from the other device first. */
  onSync: () => void;
}

/**
 * The first-run question of an empty app: collect now, or sync from the other
 * device first. A native modal `<dialog>` that does not close on Escape or a
 * backdrop press: the app must not begin a minutes-long crawl before the
 * owner has answered.
 */
export function FirstRunDialog({ onUpdate, onSync }: FirstRunDialogProps) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    if (node === null || node.open) return;
    node.showModal();
    return () => {
      if (node.open) node.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="undo-dialog first-run-dialog"
      aria-labelledby={titleId}
      onCancel={keepDialogOpen}
    >
      <h2 id={titleId} className="undo-dialog-title">
        Обновить вакансии или синхронизировать?
      </h2>
      <p className="undo-dialog-text">
        Список вакансий пока пуст. Если вы уже собирали их на компьютере или телефоне,
        синхронизируйте устройства — данные придут без ожидания. Если нет — запустите
        первое обновление, оно займёт несколько минут.
      </p>
      <div className="undo-dialog-actions">
        <button type="button" className="first-run-update" onClick={onUpdate}>
          Обновить сейчас
        </button>
        <button type="button" className="first-run-sync" onClick={onSync}>
          Синхронизировать
        </button>
      </div>
    </dialog>
  );
}
