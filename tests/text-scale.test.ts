import { describe, expect, it } from "vitest";

import {
  acceptTextSize,
  applyTextScale,
  dragTextSize,
  initialTextSizeView,
  percentOfScale,
  rejectTextSize,
  scaleFactor,
  settleTextSize,
  TEXT_SCALE_PROPERTY,
} from "../lib/text-scale";

describe("scaleFactor", () => {
  it("turns a percent into the multiplier the stylesheet multiplies by", () => {
    expect(scaleFactor(90)).toBe("0.9");
    expect(scaleFactor(95)).toBe("0.95");
    expect(scaleFactor(100)).toBe("1");
    expect(scaleFactor(105)).toBe("1.05");
    expect(scaleFactor(110)).toBe("1.1");
    expect(scaleFactor(125)).toBe("1.25");
    expect(scaleFactor(150)).toBe("1.5");
  });
});

describe("applyTextScale", () => {
  it("writes the multiplier into the root element's style", () => {
    const written: Record<string, string> = {};
    const root = {
      style: {
        setProperty(name: string, value: string) {
          written[name] = value;
        },
      },
    } as unknown as HTMLElement;

    applyTextScale(120, root);

    expect(written).toEqual({ [TEXT_SCALE_PROPERTY]: "1.2" });
    expect(TEXT_SCALE_PROPERTY).toBe("--text-scale");
  });
});

describe("dragging the slider", () => {
  it("moves the number under the thumb and leaves the page alone", () => {
    const start = initialTextSizeView(100);

    const dragged = dragTextSize(start, 130);

    expect(dragged.shown).toBe(130);
    expect(dragged.applied).toBe(100);
    expect(dragged.saved).toBe(100);
  });

  it("turns the page to the shown size only on the release", () => {
    const dragged = dragTextSize(initialTextSizeView(100), 130);

    const { view, store } = settleTextSize(dragged);

    expect(view.applied).toBe(130);
    expect(view.shown).toBe(130);
    expect(store).toBe(130);
  });

  it("stores nothing when the thumb came back to the saved size", () => {
    const dragged = dragTextSize(initialTextSizeView(110), 110);

    const { view, store } = settleTextSize(dragged);

    expect(store).toBeNull();
    expect(view.applied).toBe(110);
  });

  it("puts the page and the thumb back when the server refuses", () => {
    const settled = settleTextSize(dragTextSize(initialTextSizeView(100), 130)).view;

    const refused = rejectTextSize(settled);

    expect(refused.shown).toBe(100);
    expect(refused.applied).toBe(100);
    expect(refused.saved).toBe(100);
  });

  it("treats the release as saved once the server confirms it", () => {
    const settled = settleTextSize(dragTextSize(initialTextSizeView(100), 130)).view;

    const confirmed = acceptTextSize(settled);

    expect(confirmed.saved).toBe(130);
    expect(confirmed.applied).toBe(130);
    expect(settleTextSize(dragTextSize(confirmed, 130)).store).toBeNull();
  });
});

describe("percentOfScale", () => {
  it("reads back the percent the document is already drawn at", () => {
    expect(percentOfScale("1.15", 100)).toBe(115);
    expect(percentOfScale("0.9", 100)).toBe(90);
    expect(percentOfScale("1.5", 100)).toBe(150);
  });

  it("falls back when the document says nothing usable", () => {
    expect(percentOfScale("", 105)).toBe(105);
    expect(percentOfScale("abc", 105)).toBe(105);
  });

  it("ignores a multiplier outside the slider's range", () => {
    expect(percentOfScale("2.4", 100)).toBe(100);
    expect(percentOfScale("0.5", 100)).toBe(100);
  });
});
