import { TEXT_SCALE_MAX, TEXT_SCALE_MIN, TEXT_SCALE_STEP, TEXT_SCALE_VALUES } from "./settings";

/** The CSS custom property the root element carries; the stylesheet scales by it. */
export const TEXT_SCALE_PROPERTY = "--text-scale";

/**
 * A percent as the multiplier the stylesheet needs. Whole percents divide
 * cleanly, so the number is written without a trailing `.0` or a long tail:
 * 100 is `1`, 110 is `1.1`, 125 is `1.25`.
 */
export function scaleFactor(percent: number): string {
  return String(percent / 100);
}

/**
 * Applies the percent to the document. The control calls this when the drag is
 * released and when a refused save rolls the page back — never while the thumb
 * is moving, because growing the page mid-drag moves the slider under the hand.
 */
export function applyTextScale(percent: number, root: HTMLElement): void {
  root.style.setProperty(TEXT_SCALE_PROPERTY, scaleFactor(percent));
}

/** What the slider knows: three percents that move at different moments. */
export interface TextSizeView {
  /** The number under the thumb. It follows the drag, nothing else does. */
  shown: number;
  /** The percent the page is drawn at: the last released one. */
  applied: number;
  /** The percent the server holds: what a failure goes back to. */
  saved: number;
}

export function initialTextSizeView(percent: number): TextSizeView {
  return { shown: percent, applied: percent, saved: percent };
}

/**
 * The thumb moved. Only the number follows: growing the page under the hand
 * would move the slider itself, because every line around it is `rem`-sized,
 * so the release is where the page changes.
 */
export function dragTextSize(view: TextSizeView, percent: number): TextSizeView {
  return { ...view, shown: percent };
}

/**
 * The drag ended. The page takes the shown size now, and `store` says whether
 * the server needs to hear about it — a drag that ended where it started is
 * not a change worth a request.
 */
export function settleTextSize(view: TextSizeView): { view: TextSizeView; store: number | null } {
  return {
    view: { ...view, applied: view.shown },
    store: view.shown === view.saved ? null : view.shown,
  };
}

/**
 * The server stored `percent`. The stored size is the one the request carried —
 * not whatever the thumb did while it was in flight.
 */
export function acceptTextSize(view: TextSizeView, percent: number): TextSizeView {
  return { ...view, saved: percent };
}

/** The server refused: the page and the thumb go back to the stored size. */
export function rejectTextSize(view: TextSizeView): TextSizeView {
  return { ...view, shown: view.saved, applied: view.saved };
}

/**
 * What a failed save leaves on screen. A newer release waiting its turn is the
 * owner's latest word: the page keeps it and the next attempt decides, so the
 * old size must not flash back. With nothing queued there is nothing left to
 * try, and the page returns to the size the database holds.
 */
export function failTextSize(view: TextSizeView, moreComing: boolean): TextSizeView | null {
  return moreComing ? null : rejectTextSize(view);
}

/**
 * The percent a document already drawn at that multiplier shows.
 *
 * The page keeps `--text-scale` on `<html>` across a client-side navigation —
 * the root layout is not re-rendered — so a newly mounted slider must read what
 * is actually on screen, not only what the server said, or it would show one
 * number while the text is drawn at another.
 */
export function percentOfScale(value: string, fallback: number): number {
  const scale = Number.parseFloat(value);
  if (!Number.isFinite(scale)) return fallback;
  const percent =
    Math.round((scale * 100) / TEXT_SCALE_STEP) * TEXT_SCALE_STEP;
  return TEXT_SCALE_VALUES.includes(percent) ? percent : fallback;
}
