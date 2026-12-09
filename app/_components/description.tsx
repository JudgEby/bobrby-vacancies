"use client";

import { useState } from "react";

/** Longer than this and the card offers a toggle; shorter text fits four lines. */
const EXPAND_THRESHOLD = 220;

/**
 * The description preview. Four lines are always visible; a long text gets a
 * toggle rather than a truncated paragraph with no way to read the rest.
 */
export function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const expandable = text.length > EXPAND_THRESHOLD;

  return (
    <div className="card-text-block">
      <p className={open ? "card-text is-open" : "card-text"}>{text}</p>
      {expandable ? (
        <button
          type="button"
          className="link-button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
        >
          {open ? "свернуть" : "показать полностью"}
        </button>
      ) : null}
    </div>
  );
}
