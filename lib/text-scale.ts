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
 * Applies the percent to the document. The control calls this while the owner
 * drags, so the text grows under the thumb without waiting for the server.
 */
export function applyTextScale(percent: number, root: HTMLElement): void {
  root.style.setProperty(TEXT_SCALE_PROPERTY, scaleFactor(percent));
}
