"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { TagSummary } from "@/lib/repository";
import {
  placeTagMenu,
  TAG_MENU_MIN_HEIGHT_REM,
  type TagMenuPlacement,
} from "@/lib/tag-menu-placement";
import type { TagColor } from "@/lib/tags";

import { TagForm } from "./tag-form";

/**
 * A layout effect in the browser, a passive one on the server render: the
 * server has no document to measure, and React warns about a layout effect
 * there.
 */
const useLayoutEffectOnClient = typeof window === "undefined" ? useEffect : useLayoutEffect;

export interface TagMenuProps {
  /** The tag block the menu hangs from; without it the menu stays downward. */
  anchor?: RefObject<HTMLElement | null>;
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
  anchor,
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
  const menu = useRef<HTMLDivElement | null>(null);
  /** The measured gap between the block and the menu; it grows with the text scale. */
  const gap = useRef<number | null>(null);
  const [placement, setPlacement] = useState<TagMenuPlacement>({ side: "down", maxHeight: null });

  // Measured before the first paint and again whenever the content changes
  // size (the create form opens, a line of error appears): if the menu does not
  // fit under the block, it flips above and is capped to the room it has.
  useLayoutEffectOnClient(() => {
    const node = menu.current;
    const block = anchor?.current ?? null;
    if (node === null || block === null) return;

    const anchorRect = block.getBoundingClientRect();
    if (gap.current === null) {
      gap.current = Math.max(0, node.getBoundingClientRect().top - anchorRect.bottom);
    }

    // Lift the inline ceiling for one synchronous read, so the height measured
    // is the one the menu wants, not the one its last cap allowed.
    const capped = node.style.maxHeight;
    node.style.maxHeight = "";
    const menuHeight = node.getBoundingClientRect().height;
    node.style.maxHeight = capped;

    const rootFontPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    setPlacement(
      placeTagMenu({
        anchorTop: anchorRect.top,
        anchorBottom: anchorRect.bottom,
        gap: gap.current,
        menuHeight,
        viewportHeight: window.innerHeight,
        minHeight: TAG_MENU_MIN_HEIGHT_REM * rootFontPx,
      }),
    );
  }, [anchor, creating, error, formError, tags.length]);

  return (
    <div
      ref={menu}
      className={placement.side === "up" ? "tag-menu is-up" : "tag-menu"}
      style={placement.maxHeight === null ? undefined : { maxHeight: `${placement.maxHeight}px` }}
      role="group"
      aria-label="Тэги"
    >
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
