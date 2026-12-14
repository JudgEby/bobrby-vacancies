"use client";

import { useState } from "react";

import { TAG_COLORS, TAG_COLOR_LABEL, TAG_NAME_MAX, type TagColor } from "@/lib/tags";

export interface TagFormProps {
  initialName?: string;
  initialColor?: TagColor;
  /** «Создать» on the card and in the settings, «Сохранить» while editing. */
  submitLabel: string;
  busy?: boolean;
  /** The line under the form: a duplicate name, a refused save. */
  error?: string | null;
  onSubmit: (name: string, color: TagColor) => void;
  onCancel: () => void;
}

/**
 * The one place a tag's word and colour are typed: the card's menu creates with
 * it and the sidebar's settings create and edit with it, so the two cannot drift
 * into different rules or different swatches.
 */
export function TagForm({
  initialName = "",
  initialColor = TAG_COLORS[0],
  submitLabel,
  busy = false,
  error = null,
  onSubmit,
  onCancel,
}: TagFormProps) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState<TagColor>(initialColor);

  return (
    <form
      className="tag-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(name, color);
      }}
    >
      <input
        className="tag-form-name"
        type="text"
        value={name}
        maxLength={TAG_NAME_MAX}
        placeholder="Название тэга"
        aria-label="Название тэга"
        autoComplete="off"
        disabled={busy}
        onChange={(event) => setName(event.currentTarget.value)}
      />

      <div className="tag-form-colors" role="radiogroup" aria-label="Цвет тэга">
        {TAG_COLORS.map((key) => (
          <label key={key} className="tag-swatch-label" title={TAG_COLOR_LABEL[key]}>
            <input
              type="radio"
              className="tag-swatch"
              name="tag-color"
              data-color={key}
              checked={color === key}
              aria-label={`Цвет: ${TAG_COLOR_LABEL[key]}`}
              disabled={busy}
              onChange={() => setColor(key)}
            />
          </label>
        ))}
      </div>

      {error === null ? null : <p className="tag-error">{error}</p>}

      <div className="tag-form-actions">
        <button type="submit" className="tag-form-submit" disabled={busy}>
          {submitLabel}
        </button>
        <button type="button" className="tag-form-cancel" disabled={busy} onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}
