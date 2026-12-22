import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  ADAPTIVE_FOREGROUND_HEIGHT_DP,
  BRAND_COLOR,
  FOREGROUND_SIZES,
  LEGACY_SIZES,
  LETTER,
  SPLASH_SPECS,
} from "../scripts/android/icons.mjs";

const ROOT = join(__dirname, "..");
const RES = join(ROOT, "android", "app", "src", "main", "res");

interface RgbaImage {
  width: number;
  height: number;
  channels: number;
  data: Buffer;
}

async function readPixels(relativePath: string): Promise<RgbaImage> {
  const { data, info } = await sharp(join(RES, relativePath))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, channels: info.channels, data };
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

function hasBrandPixel(image: RgbaImage): boolean {
  const [br, bg, bb] = brandRgb();
  for (let index = 0; index < image.data.length; index += image.channels) {
    const [r, g, b, alpha] = [
      image.data[index],
      image.data[index + 1],
      image.data[index + 2],
      image.data[index + 3],
    ];
    if (alpha > 250 && r === br && g === bg && b === bb) return true;
  }
  return false;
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

  it("renders transparent adaptive foregrounds whose letter fits inside the 33 dp safe circle", async () => {
    const scale = ADAPTIVE_FOREGROUND_HEIGHT_DP / LETTER.height;
    const maxRadius = Math.hypot(LETTER.width / 2, LETTER.height / 2) * scale;
    expect(maxRadius).toBeLessThanOrEqual(33);

    for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
      const path = `mipmap-${density}/ic_launcher_foreground.png`;
      await expectSize(path, size, size);
      const image = await readPixels(path);
      expect(pixelAt(image, 0, 0)[3], path).toBe(0);
      expect(hasWhitePixel(image), path).toBe(true);
      expect(hasBrandPixel(image), path).toBe(false);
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
