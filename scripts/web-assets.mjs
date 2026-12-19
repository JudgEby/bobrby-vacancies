/**
 * Copies the OCR runtime from node_modules into web/public so the static build
 * (and therefore the Android APK) carries everything it needs offline:
 *
 * - the tesseract.js browser worker;
 * - the three LSTM-only core variants the loader may pick (relaxed SIMD, SIMD,
 *   plain) with their .wasm files — the other 17 files of tesseract.js-core stay
 *   out of the APK;
 * - the English model, gunzipped: Android build tools strip a .gz asset name
 *   and gunzip it themselves, so the app stores the raw eng.traineddata and
 *   loads it with gzip: false.
 *
 * The folders are git-ignored; the script is idempotent and skips copies whose
 * target already has the same size.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "web", "public");
const MODEL_DIR = join("node_modules", "@tesseract.js-data", "eng", "4.0.0_best_int");

const COPIES = [
  { from: "node_modules/tesseract.js/dist/worker.min.js", to: "tesseract/worker.min.js" },
  ...["relaxedsimd", "simd", ""].flatMap((variant) => {
    const stem = `tesseract-core-${variant === "" ? "" : `${variant}-`}lstm`;
    return [
      { from: `node_modules/tesseract.js-core/${stem}.wasm.js`, to: `tesseract/${stem}.wasm.js` },
      { from: `node_modules/tesseract.js-core/${stem}.wasm`, to: `tesseract/${stem}.wasm` },
    ];
  }),
];

let copied = 0;
let skipped = 0;

function ensureParent(target) {
  mkdirSync(dirname(target), { recursive: true });
}

function upToDate(target, size) {
  return existsSync(target) && statSync(target).size === size;
}

for (const { from, to } of COPIES) {
  const source = join(ROOT, from);
  const target = join(PUBLIC, to);
  const size = statSync(source).size;
  if (upToDate(target, size)) {
    skipped += 1;
    continue;
  }
  ensureParent(target);
  copyFileSync(source, target);
  copied += 1;
}

const modelGz = readFileSync(join(ROOT, MODEL_DIR, "eng.traineddata.gz"));
const model = gunzipSync(modelGz);
const modelTarget = join(PUBLIC, "tessdata", "eng.traineddata");
if (upToDate(modelTarget, model.length)) {
  skipped += 1;
} else {
  ensureParent(modelTarget);
  writeFileSync(modelTarget, model);
  copied += 1;
}

console.log(`web assets: copied ${copied}, up to date ${skipped}`);
