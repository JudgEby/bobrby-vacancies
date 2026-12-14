"use client";

import { useState } from "react";

import type { TagSummary } from "@/lib/repository";
import type { TagColor } from "@/lib/tags";

import { TagForm } from "./tag-form";

export interface TagMenuProps {
  /** The whole dictionary, alphabetical. */
  tags: TagSummary[];
  /** The tags this vacancy already carries. */
  attached: number[];
  /** Tags whose request is on its way; their rows wait. */
  pending: number[];
  /** A refused press on an existing tag: shown at the menu's own level. */
  error: string | null;
  /** A refused create: shown under the form, where its name was typed. */
  formError: string | null;
  busyCreate: boolean;
  onToggle: (tagId: number) => void;
  /** Resolves true once the tag exists, so the form knows to close itself. */
  onCreate: (name: string, color: TagColor) => Promise<boolean>;
  onClose: () => void;
}

/**
 * The menu behind a card's «+»: every tag as a checkbox, a press toggling it at
 * once and the menu staying open, so three tags go on in one visit. The last row
 * leads to the form that creates a tag and puts it on this card.
 *
 * Presentational on purpose: the island owns the requests, the optimistic state
 * and the page refresh, so this file can be read (and tested) as markup.
 */
export function TagMenu({
  tags,
  attached,
  pending,
  error,
  formError,
  busyCreate,
  onToggle,
  onCreate,
  onClose,
}: TagMenuProps) {
  const [creating, setCreating] = useState(false);

  return (
    <div className="tag-menu" role="group" aria-label="Тэги">
      <div className="tag-menu-rows">
        {tags.map((tag) => (
          <label key={tag.id} className="tag-menu-row">
            <input
              type="checkbox"
              checked={attached.includes(tag.id)}
              disabled={pending.includes(tag.id)}
              onChange={() => onToggle(tag.id)}
            />
            <span className="tag-dot" data-color={tag.color} aria-hidden="true" />
            <span className="tag-menu-name">{tag.name}</span>
          </label>
        ))}
      </div>

      {error === null ? null : <p className="tag-error">{error}</p>}

      {creating ? (
        <TagForm
          submitLabel="Создать"
          busy={busyCreate}
          error={formError}
          onSubmit={(name, color) => {
            void onCreate(name, color).then((created) => {
              if (created) setCreating(false);
            });
          }}
          onCancel={() => setCreating(false)}
        />
      ) : (
        <button type="button" className="tag-menu-create" onClick={() => setCreating(true)}>
          + Новый тэг
        </button>
      )}

      <div className="tag-menu-footer">
        <button type="button" className="tag-menu-done" onClick={onClose}>
          Готово
        </button>
      </div>
    </div>
  );
}
