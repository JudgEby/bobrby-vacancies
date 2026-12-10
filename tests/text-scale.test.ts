import { describe, expect, it } from "vitest";

import { applyTextScale, scaleFactor, TEXT_SCALE_PROPERTY } from "../lib/text-scale";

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
