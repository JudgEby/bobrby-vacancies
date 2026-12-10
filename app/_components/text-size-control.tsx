"use client";

import { useEffect, useRef, useState } from "react";

import { TEXT_SCALE_MAX, TEXT_SCALE_MIN, TEXT_SCALE_STEP } from "@/lib/settings";
import {
  acceptTextSize,
  applyTextScale,
  dragTextSize,
  failTextSize,
  initialTextSizeView,
  percentOfScale,
  settleTextSize,
  TEXT_SCALE_PROPERTY,
  type TextSizeView,
} from "@/lib/text-scale";

export interface TextSizeControlProps {
  /** The percent the server read from the database: what the page is drawn at. */
  initialPercent: number;
}

/**
 * «Размер текста»: the slider that scales the whole page.
 *
 * Every font size in `globals.css` is in `rem`, so the page follows one root
 * multiplier. Dragging moves only the number under the thumb — growing the page
 * mid-drag would shift the slider itself, since every line around it grows too —
 * and the release is what turns the page and sends the value. A refused save
 * puts the page and the thumb back on the stored size instead of leaving the
 * screen and the database disagreeing.
 */
export function TextSizeControl({ initialPercent }: TextSizeControlProps) {
  const [view, setView] = useState<TextSizeView>(() => initialTextSizeView(initialPercent));
  const current = useRef(view);
  /** A request is on its way; the next release waits for it instead of racing. */
  const inFlight = useRef(false);
  /** The percent a second release asked for while the first was in flight. */
  const queued = useRef<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A request may answer after this control is gone: its rollback must not repaint the page. */
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The root layout is not re-rendered on a client-side navigation, so the page
  // may already be drawn at a size the server value here does not know: taking
  // the drawn one keeps the thumb and the text telling the same story.
  useEffect(() => {
    const drawn = percentOfScale(
      document.documentElement.style.getPropertyValue(TEXT_SCALE_PROPERTY),
      current.current.saved,
    );
    if (drawn === current.current.saved) return;
    update(initialTextSizeView(drawn));
  }, []);

  function update(next: TextSizeView): void {
    current.current = next;
    setView(next);
  }

  function onDrag(percent: number): void {
    update(dragTextSize(current.current, percent));
  }

  function onRelease(): void {
    const settled = settleTextSize(current.current);
    update(settled.view);
    applyTextScale(settled.view.applied, document.documentElement);
    setError(null);
    if (settled.store !== null) void store(settled.store);
  }

  async function store(percent: number): Promise<void> {
    if (inFlight.current) {
      queued.current = percent;
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ textScale: percent }),
      });
      if (!response.ok) throw new Error(`settings refused ${percent}`);
      update(acceptTextSize(current.current, percent));
    } catch {
      // A release queued behind this one is the owner's newer word: keep it on
      // screen and let the next attempt speak for it.
      const back = failTextSize(current.current, queued.current !== null);
      if (back !== null) {
        update(back);
        if (mounted.current) {
          applyTextScale(back.applied, document.documentElement);
          setError("Не удалось сохранить размер текста. Попробуйте ещё раз.");
        }
      }
    } finally {
      inFlight.current = false;
      setPending(false);
      const next = queued.current;
      queued.current = null;
      if (next !== null && next !== current.current.saved) void store(next);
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
        value={view.shown}
        aria-label="Размер текста"
        aria-valuetext={`${view.shown} процентов`}
        onChange={(event) => onDrag(Number(event.target.value))}
        onPointerUp={onRelease}
        onKeyUp={onRelease}
        onBlur={onRelease}
      />
      <span className="text-size-hint is-large" aria-hidden="true">
        А
      </span>
      <output className="text-size-value" aria-live="polite">
        {view.shown} %
      </output>
      {error === null ? null : (
        <p className="text-size-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
