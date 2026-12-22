import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  BRAND_COLOR,
  DEBUG_BRAND_COLOR,
  FOREGROUND_SIZES,
  LEGACY_SIZES,
  SPLASH_SPECS,
  extractLetterPath,
} from "../scripts/android/icons.mjs";

const ROOT = join(__dirname, "..");
const RES = join(ROOT, "android", "app", "src", "main", "res");
const DEBUG_RES = join(ROOT, "android", "app", "src", "debug", "res");

interface RgbaImage {
  width: number;
  height: number;
  channels: number;
  data: Buffer;
}

async function readPixelsFrom(res: string, relativePath: string): Promise<RgbaImage> {
  const { data, info } = await sharp(join(res, relativePath))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, channels: info.channels, data };
}

async function readPixels(relativePath: string): Promise<RgbaImage> {
  return readPixelsFrom(RES, relativePath);
}

function pixelAt(image: RgbaImage, x: number, y: number): [number, number, number, number] {
  const index = (y * image.width + x) * image.channels;
  return [image.data[index], image.data[index + 1], image.data[index + 2], image.data[index + 3]];
}

function brandRgb(): [number, number, number] {
  return [
    Number.parseInt(BRAND_COLOR.slice(1, 3), 16),
    Number.parseInt(BRAND_COLOR.slice(3, 5), 16),
    Number.parseInt(BRAND_COLOR.slice(5, 7), 16),
  ];
}

function hasWhitePixel(image: RgbaImage): boolean {
  for (let index = 0; index < image.data.length; index += image.channels) {
    const [r, g, b, alpha] = [
      image.data[index],
      image.data[index + 1],
      image.data[index + 2],
      image.data[index + 3],
    ];
    if (alpha > 250 && r > 245 && g > 245 && b > 245) return true;
  }
  return false;
}

function rgbOf(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function hasRgbPixel(image: RgbaImage, rgb: [number, number, number]): boolean {
  const [red, green, blue] = rgb;
  for (let index = 0; index < image.data.length; index += image.channels) {
    const [r, g, b, alpha] = [
      image.data[index],
      image.data[index + 1],
      image.data[index + 2],
      image.data[index + 3],
    ];
    if (alpha > 250 && r === red && g === green && b === blue) return true;
  }
  return false;
}

function hasBrandPixel(image: RgbaImage): boolean {
  return hasRgbPixel(image, brandRgb());
}

function maxPaintedRadiusDp(image: RgbaImage): number {
  const canvasDp = 108;
  const center = image.width / 2;
  let max = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const alpha = image.data[(y * image.width + x) * image.channels + 3];
      if (alpha > 0) {
        const radius = (Math.hypot(x + 0.5 - center, y + 0.5 - center) * canvasDp) / image.width;
        if (radius > max) max = radius;
      }
    }
  }
  return max;
}

async function expectSize(relativePath: string, width: number, height: number): Promise<void> {
  const meta = await sharp(join(RES, relativePath)).metadata();
  expect(meta.width, relativePath).toBe(width);
  expect(meta.height, relativePath).toBe(height);
}

function readResource(relativePath: string): string {
  return readFileSync(join(RES, relativePath), "utf8");
}

describe("Android brand assets", () => {
  it("uses the brand violet for the adaptive icon and points both adaptive icons at the new foreground", () => {
    expect(BRAND_COLOR).toBe("#6D28D9");
    expect(readResource("values/ic_launcher_background.xml")).toContain(
      '<color name="ic_launcher_background">#6D28D9</color>',
    );

    for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
      const xml = readResource(`mipmap-anydpi-v26/${name}`);
      expect(xml, name).toContain("@color/ic_launcher_background");
      expect(xml, name).toContain("@mipmap/ic_launcher_foreground");
    }

    expect(existsSync(join(RES, "drawable-v24", "ic_launcher_foreground.xml"))).toBe(false);
  });

  it("wires the generator into package.json", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["android:icons"]).toBe("node scripts/android/icons.mjs");
  });

  it("renders legacy and round launcher icons for every density in the brand colours", async () => {
    const [br, bg, bb] = brandRgb();

    for (const [density, size] of Object.entries(LEGACY_SIZES)) {
      const squarePath = `mipmap-${density}/ic_launcher.png`;
      await expectSize(squarePath, size, size);
      const square = await readPixels(squarePath);
      expect(Array.from(pixelAt(square, 0, 0)), squarePath).toEqual([br, bg, bb, 255]);
      expect(hasWhitePixel(square), squarePath).toBe(true);

      const roundPath = `mipmap-${density}/ic_launcher_round.png`;
      await expectSize(roundPath, size, size);
      const round = await readPixels(roundPath);
      expect(pixelAt(round, 0, 0)[3], roundPath).toBe(0);
      expect(hasBrandPixel(round), roundPath).toBe(true);
      expect(hasWhitePixel(round), roundPath).toBe(true);
    }
  });

  it("renders transparent adaptive foregrounds whose painted letter fits inside the 33 dp safe circle", async () => {
    for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
      const path = `mipmap-${density}/ic_launcher_foreground.png`;
      await expectSize(path, size, size);
      const image = await readPixels(path);
      expect(pixelAt(image, 0, 0)[3], path).toBe(0);
      expect(hasWhitePixel(image), path).toBe(true);
      expect(hasBrandPixel(image), path).toBe(false);
      expect(maxPaintedRadiusDp(image), path).toBeLessThanOrEqual(33);
    }
  });

  it("extracts exactly one white letter path and rejects zero or several", () => {
    const icon = readFileSync(join(ROOT, "app", "icon.svg"), "utf8");
    expect(extractLetterPath(icon)).toContain("M 52.5 33.5");

    const white = '<path fill="#ffffff" d="M0 0h1v1z"/>';
    expect(() => extractLetterPath(`<svg>${white}${white}</svg>`)).toThrow(
      /expected one white letter path, found 2/,
    );
    expect(() =>
      extractLetterPath('<svg><path fill="#6D28D9" d="M0 0h1v1z"/></svg>'),
    ).toThrow(/expected one white letter path, found 0/);
  });

  it("renders a distinct orange launcher icon with a DEV label for the debug build at every density", async () => {
    expect(DEBUG_BRAND_COLOR).toBe("#EA580C");
    expect(DEBUG_BRAND_COLOR).not.toBe(BRAND_COLOR);
    expect(readFileSync(join(DEBUG_RES, "values/ic_launcher_background.xml"), "utf8")).toContain(
      `<color name="ic_launcher_background">${DEBUG_BRAND_COLOR}</color>`,
    );
    const debugRgb = rgbOf(DEBUG_BRAND_COLOR);

    for (const [density, size] of Object.entries(LEGACY_SIZES)) {
      const squarePath = `mipmap-${density}/ic_launcher.png`;
      const squareMeta = await sharp(join(DEBUG_RES, squarePath)).metadata();
      expect(squareMeta.width, squarePath).toBe(size);
      expect(squareMeta.height, squarePath).toBe(size);
      const square = await readPixelsFrom(DEBUG_RES, squarePath);
      expect(Array.from(pixelAt(square, 0, 0)), squarePath).toEqual([...debugRgb, 255]);
      expect(hasWhitePixel(square), squarePath).toBe(true);

      const roundPath = `mipmap-${density}/ic_launcher_round.png`;
      const roundMeta = await sharp(join(DEBUG_RES, roundPath)).metadata();
      expect(roundMeta.width, roundPath).toBe(size);
      expect(roundMeta.height, roundPath).toBe(size);
      const round = await readPixelsFrom(DEBUG_RES, roundPath);
      expect(pixelAt(round, 0, 0)[3], roundPath).toBe(0);
      expect(hasRgbPixel(round, debugRgb), roundPath).toBe(true);
      expect(hasWhitePixel(round), roundPath).toBe(true);

      const foregroundPath = `mipmap-${density}/ic_launcher_foreground.png`;
      const foregroundMeta = await sharp(join(DEBUG_RES, foregroundPath)).metadata();
      expect(foregroundMeta.width, foregroundPath).toBe(
        FOREGROUND_SIZES[density as keyof typeof FOREGROUND_SIZES],
      );
      expect(foregroundMeta.height, foregroundPath).toBe(
        FOREGROUND_SIZES[density as keyof typeof FOREGROUND_SIZES],
      );
      const foreground = await readPixelsFrom(DEBUG_RES, foregroundPath);
      expect(pixelAt(foreground, 0, 0)[3], foregroundPath).toBe(0);
      expect(hasWhitePixel(foreground), foregroundPath).toBe(true);
      expect(hasRgbPixel(foreground, debugRgb), foregroundPath).toBe(false);
      expect(maxPaintedRadiusDp(foreground), foregroundPath).toBeLessThanOrEqual(33);
    }
  });

  it("renders every splash image at its original size on the brand violet with the white letter", async () => {
    const [br, bg, bb] = brandRgb();

    for (const spec of SPLASH_SPECS) {
      await expectSize(spec.path, spec.width, spec.height);
      const image = await readPixels(spec.path);
      expect(Array.from(pixelAt(image, 0, 0)), spec.path).toEqual([br, bg, bb, 255]);
      expect(hasWhitePixel(image), spec.path).toBe(true);
    }
  });
});
