import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

/**
 * Renders the Android launcher icons and splash screens from app/icon.svg:
 * violet squares and circles with the white letter, a transparent adaptive
 * foreground inside the 33 dp safe circle, and violet splash images with the
 * centred letter. The PNGs are committed; run `npm run android:icons` after
 * changing the source icon.
 */

export const BRAND_COLOR = "#6D28D9";
export const DEBUG_BRAND_COLOR = "#EA580C";
export const LETTER = { centerX: 95.75, centerY: 96.5, width: 86.5, height: 126 };
export const ADAPTIVE_FOREGROUND_HEIGHT_DP = 54;

export const LEGACY_SIZES = {
  mdpi: 48,
  hdpi: 72,
  xhdpi: 96,
  xxhdpi: 144,
  xxxhdpi: 192,
};

export const FOREGROUND_SIZES = {
  mdpi: 108,
  hdpi: 162,
  xhdpi: 216,
  xxhdpi: 324,
  xxxhdpi: 432,
};

export const SPLASH_SPECS = [
  { path: "drawable/splash.png", width: 480, height: 320 },
  { path: "drawable-land-mdpi/splash.png", width: 480, height: 320 },
  { path: "drawable-land-hdpi/splash.png", width: 800, height: 480 },
  { path: "drawable-land-xhdpi/splash.png", width: 1280, height: 720 },
  { path: "drawable-land-xxhdpi/splash.png", width: 1600, height: 960 },
  { path: "drawable-land-xxxhdpi/splash.png", width: 1920, height: 1280 },
  { path: "drawable-port-mdpi/splash.png", width: 320, height: 480 },
  { path: "drawable-port-hdpi/splash.png", width: 480, height: 800 },
  { path: "drawable-port-xhdpi/splash.png", width: 720, height: 1280 },
  { path: "drawable-port-xxhdpi/splash.png", width: 960, height: 1600 },
  { path: "drawable-port-xxxhdpi/splash.png", width: 1280, height: 1920 },
];

const SPLASH_LETTER_SHARE = 0.28;

export function extractLetterPath(svg) {
  const matches = [...svg.matchAll(/<path\b[^>]*\bfill="#ffffff"[^>]*>/gi)];
  if (matches.length !== 1) {
    throw new Error(`app/icon.svg: expected one white letter path, found ${matches.length}`);
  }
  const d = matches[0][0].match(/\bd="([^"]+)"/i)?.[1];
  if (!d) throw new Error("app/icon.svg: white letter path has no d attribute");
  return d;
}

function letterPath(root) {
  return extractLetterPath(readFileSync(join(root, "app", "icon.svg"), "utf8"));
}

function letterTransform(scale, centerX, centerY) {
  return `translate(${centerX} ${centerY}) scale(${scale}) translate(${-LETTER.centerX} ${-LETTER.centerY})`;
}

function squareIconSvg(size, d) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 192 192">
    <rect width="192" height="192" fill="${BRAND_COLOR}"/>
    <path fill="#ffffff" fill-rule="evenodd" d="${d}"/>
  </svg>`;
}

function roundIconSvg(size, d) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 192 192">
    <circle cx="96" cy="96" r="96" fill="${BRAND_COLOR}"/>
    <path fill="#ffffff" fill-rule="evenodd" d="${d}"/>
  </svg>`;
}

function adaptiveForegroundSvg(size, d) {
  const scale = ADAPTIVE_FOREGROUND_HEIGHT_DP / LETTER.height;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">
    <path fill="#ffffff" fill-rule="evenodd" d="${d}" transform="${letterTransform(scale, 54, 54)}"/>
  </svg>`;
}

const DEV_LABEL_FONT = 'font-family="Arial, Helvetica, sans-serif" font-weight="bold" fill="#ffffff"';

function debugSquareIconSvg(size, d) {
  const scale = 0.68;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 192 192">
    <rect width="192" height="192" fill="${DEBUG_BRAND_COLOR}"/>
    <path fill="#ffffff" fill-rule="evenodd" d="${d}" transform="${letterTransform(scale, 96, 76)}"/>
    <text x="96" y="168" text-anchor="middle" font-size="40" ${DEV_LABEL_FONT}>DEV</text>
  </svg>`;
}

function debugRoundIconSvg(size, d) {
  const scale = 0.68;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 192 192">
    <circle cx="96" cy="96" r="96" fill="${DEBUG_BRAND_COLOR}"/>
    <path fill="#ffffff" fill-rule="evenodd" d="${d}" transform="${letterTransform(scale, 96, 76)}"/>
    <text x="96" y="168" text-anchor="middle" font-size="40" ${DEV_LABEL_FONT}>DEV</text>
  </svg>`;
}

function debugAdaptiveForegroundSvg(size, d) {
  const scale = 36 / LETTER.height;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">
    <path fill="#ffffff" fill-rule="evenodd" d="${d}" transform="${letterTransform(scale, 54, 45)}"/>
    <text x="54" y="82" text-anchor="middle" font-size="13" ${DEV_LABEL_FONT}>DEV</text>
  </svg>`;
}

function splashSvg(width, height, d) {
  const letterHeight = Math.round(Math.min(width, height) * SPLASH_LETTER_SHARE);
  const scale = letterHeight / LETTER.height;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" fill="${BRAND_COLOR}"/>
    <path fill="#ffffff" fill-rule="evenodd" d="${d}" transform="${letterTransform(scale, width / 2, height / 2)}"/>
  </svg>`;
}

async function render(res, relativePath, svg) {
  const destination = join(res, relativePath);
  mkdirSync(dirname(destination), { recursive: true });
  await sharp(Buffer.from(svg)).png().toFile(destination);
  return relativePath;
}

export async function renderAll(root = process.cwd()) {
  const res = join(root, "android", "app", "src", "main", "res");
  const d = letterPath(root);
  const written = [];

  for (const [density, size] of Object.entries(LEGACY_SIZES)) {
    written.push(
      await render(res, `mipmap-${density}/ic_launcher.png`, squareIconSvg(size, d)),
    );
    written.push(
      await render(res, `mipmap-${density}/ic_launcher_round.png`, roundIconSvg(size, d)),
    );
  }

  for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
    written.push(
      await render(
        res,
        `mipmap-${density}/ic_launcher_foreground.png`,
        adaptiveForegroundSvg(size, d),
      ),
    );
  }

  for (const spec of SPLASH_SPECS) {
    written.push(await render(res, spec.path, splashSvg(spec.width, spec.height, d)));
  }

  const debugRes = join(root, "android", "app", "src", "debug", "res");
  for (const [density, size] of Object.entries(LEGACY_SIZES)) {
    written.push(
      await render(debugRes, `mipmap-${density}/ic_launcher.png`, debugSquareIconSvg(size, d)),
    );
    written.push(
      await render(debugRes, `mipmap-${density}/ic_launcher_round.png`, debugRoundIconSvg(size, d)),
    );
  }
  for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
    written.push(
      await render(
        debugRes,
        `mipmap-${density}/ic_launcher_foreground.png`,
        debugAdaptiveForegroundSvg(size, d),
      ),
    );
  }
  const debugBackground = join(debugRes, "values", "ic_launcher_background.xml");
  mkdirSync(dirname(debugBackground), { recursive: true });
  writeFileSync(
    debugBackground,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${DEBUG_BRAND_COLOR}</color>\n</resources>\n`,
  );
  written.push(debugBackground);

  return written;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  renderAll()
    .then((files) => console.log(`android: rendered ${files.length} brand assets`))
    .catch((error) => {
      console.error(`android: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}
