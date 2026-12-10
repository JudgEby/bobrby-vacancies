"use client";

import { useRef, useState } from "react";

import { TEXT_SCALE_MAX, TEXT_SCALE_MIN, TEXT_SCALE_STEP } from "@/lib/settings";
import { applyTextScale } from "@/lib/text-scale";

export interface TextSizeControlProps {
  /** The percent the server read from the database: what the page is drawn at. */
  initialPercent: number;
}

/**
 * «Размер текста»: the slider that scales the whole page.
 *
 * Every font size in `globals.css` is in `rem`, so the page follows one root
 * multiplier. Moving the thumb sets that multiplier on the document — the text
 * grows under the hand, no request in the way — and the value is stored when
 * the drag ends. A failed save puts back the last stored size instead of
 * leaving the screen and the database disagreeing.
 */
export function TextSizeControl({ initialPercent }: TextSizeControlProps) {
  const [percent, setPercent] = useState(initialPercent);
  const saved = useRef(initialPercent);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function preview(next: number): void {
    setPercent(next);
    applyTextScale(next, document.documentElement);
  }

  async function store(next: number): Promise<void> {
    if (next === saved.current) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ textScale: next }),
      });
      if (!response.ok) {
        setError("Не удалось сохранить размер текста. Попробуйте ещё раз.");
        preview(saved.current);
        return;
      }
      saved.current = next;
    } catch {
      setError("Не удалось сохранить размер текста. Попробуйте ещё раз.");
      preview(saved.current);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="text-size" aria-busy={pending}>
      <span className="text-size-label">Размер текста</span>
      <span className="text-size-hint" aria-hidden="true">
        а
      </span>
      <input
        type="range"
        min={TEXT_SCALE_MIN}
        max={TEXT_SCALE_MAX}
        step={TEXT_SCALE_STEP}
        value={percent}
        aria-label="Размер текста"
        aria-valuetext={`${percent} процентов`}
        onChange={(event) => preview(Number(event.target.value))}
        onPointerUp={() => void store(percent)}
        onKeyUp={() => void store(percent)}
        onBlur={() => void store(percent)}
      />
      <span className="text-size-hint is-large" aria-hidden="true">
        А
      </span>
      <output className="text-size-value" aria-live="polite">
        {percent} %
      </output>
      {error === null ? null : (
        <p className="text-size-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
