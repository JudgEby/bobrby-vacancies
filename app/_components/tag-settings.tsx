"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import type { TagSummary } from "@/lib/repository";
import { TagRequestError, tagClient } from "@/lib/tag-client";
import { tagErrorMessage, type TagColor } from "@/lib/tags";

import { ConfirmDialog } from "./confirm-dialog";
import { TagForm } from "./tag-form";

export interface TagSettingsListProps {
  tags: TagSummary[];
  /** The tag whose row is a form, or null. */
  editing: number | null;
  /** The new-tag form is open. */
  creating: boolean;
  busy: boolean;
  error: string | null;
  /** Opens a row's form, or `null` closes whichever form is open. */
  onEdit: (id: number | null) => void;
  /** `null` creates, an id renames and recolours. */
  onSave: (id: number | null, name: string, color: TagColor) => void;
  /** Asks for the confirmation the island owns. */
  onDelete: (id: number) => void;
  onCreateStart: () => void;
}

/**
 * The dictionary as the settings view shows it. Presentational on purpose: the
 * island above it owns the requests and the page refresh.
 */
export function TagSettingsList({
  tags,
  editing,
  creating,
  busy,
  error,
  onEdit,
  onSave,
  onDelete,
  onCreateStart,
}: TagSettingsListProps) {
  const formOpen = editing !== null || creating;

  return (
    <div className="tag-settings-list">
      {tags.length === 0 ? <p className="tag-settings-empty">Тэгов пока нет</p> : null}

      {tags.map((tag) =>
        editing === tag.id ? (
          <TagForm
            key={tag.id}
            initialName={tag.name}
            initialColor={tag.color as TagColor}
            submitLabel="Сохранить"
            busy={busy}
            error={error}
            onSubmit={(name, color) => onSave(tag.id, name, color)}
            onCancel={() => onEdit(null)}
          />
        ) : (
          <div key={tag.id} className="tag-row">
            <span className="tag-dot" data-color={tag.color} aria-hidden="true" />
            <span className="tag-row-name">{tag.name}</span>
            <span className="tag-row-count">{tag.count}</span>
            <button type="button" className="tag-row-edit" onClick={() => onEdit(tag.id)}>
              Изменить
            </button>
            <button
              type="button"
              className="tag-row-delete"
              aria-label={`Удалить тэг «${tag.name}»`}
              onClick={() => onDelete(tag.id)}
            >
              Удалить
            </button>
          </div>
        ),
      )}

      {creating ? (
        <TagForm
          submitLabel="Создать"
          busy={busy}
          error={error}
          onSubmit={(name, color) => onSave(null, name, color)}
          onCancel={() => onEdit(null)}
        />
      ) : (
        <button type="button" className="tag-settings-add" onClick={onCreateStart}>
          + Новый тэг
        </button>
      )}

      {formOpen || error === null ? null : <p className="tag-error">{error}</p>}
    </div>
  );
}

/**
 * The sidebar's tag section: the dictionary, read when the settings open and
 * kept while they stay open. A successful change refreshes the list behind the
 * sidebar, so the cards' chips and the filter bar follow.
 */
export function TagSettings({ open }: { open: boolean }) {
  const router = useRouter();
  const [tags, setTags] = useState<TagSummary[] | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** The tag whose deletion is being confirmed. */
  const [deleting, setDeleting] = useState<number | null>(null);

  useEffect(() => {
    if (!open || tags !== null) return;
    let live = true;
    tagClient
      .list()
      .then((list) => {
        if (live) setTags(list);
      })
      .catch(() => {
        if (live) setFailed(tagErrorMessage(0));
      });
    return () => {
      live = false;
    };
  }, [open, tags]);

  function save(id: number | null, name: string, color: TagColor): void {
    setBusy(true);
    setError(null);
    const request = id === null ? tagClient.create(name, color) : tagClient.update(id, name, color);
    request
      .then(() => tagClient.list())
      .then((list) => {
        setTags(list);
        setEditing(null);
        setCreating(false);
        router.refresh();
      })
      .catch((cause: unknown) => {
        setError(tagErrorMessage(cause instanceof TagRequestError ? cause.status : 0));
      })
      .finally(() => setBusy(false));
  }

  function remove(id: number): void {
    setBusy(true);
    setError(null);
    tagClient
      .remove(id)
      .then(() => tagClient.list())
      .then((list) => {
        setTags(list);
        setDeleting(null);
        router.refresh();
      })
      .catch((cause: unknown) => {
        setError(tagErrorMessage(cause instanceof TagRequestError ? cause.status : 0));
      })
      .finally(() => setBusy(false));
  }

  const doomed = deleting === null ? null : (tags ?? []).find((tag) => tag.id === deleting) ?? null;
  // «снимется с 12 вакансий», «с 21 вакансии»: the preposition governs the case.
  const withWord =
    doomed === null
      ? ""
      : `${doomed.count} ${doomed.count % 10 === 1 && doomed.count % 100 !== 11 ? "вакансии" : "вакансий"}`;

  return (
    <section className="tag-settings" aria-label="Тэги">
      <h2 className="sidebar-heading">Тэги</h2>
      {tags !== null ? (
        <TagSettingsList
          tags={tags}
          editing={editing}
          creating={creating}
          busy={busy}
          error={error}
          onEdit={(id) => {
            setEditing(id);
            setCreating(false);
            setError(null);
          }}
          onSave={save}
          onDelete={(id) => {
            setError(null);
            setDeleting(id);
          }}
          onCreateStart={() => {
            setCreating(true);
            setEditing(null);
            setError(null);
          }}
        />
      ) : null}
      {tags === null && failed !== null ? <p className="tag-error">{failed}</p> : null}

      <ConfirmDialog
        open={doomed !== null}
        title={doomed === null ? "" : `Удалить тэг «${doomed.name}»?`}
        text={
          doomed === null
            ? ""
            : `Он снимется с ${withWord}. Вернуть его можно кнопкой отмены в списке.`
        }
        confirmLabel="Удалить"
        busy={busy}
        onConfirm={() => {
          if (deleting !== null) remove(deleting);
        }}
        onClose={() => setDeleting(null)}
      />
    </section>
  );
}
