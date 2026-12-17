import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * Trimming the packaged dependency trees before electron-builder packs them.
 *
 * `npm install` brings whole packages, not what one Windows x64 run uses:
 * every platform prebuild of better-sqlite3, its SQLite C sources, the unused
 * small OCR model variant, the wasm fallback of sharp and both browser
 * bundles of the tesseract core. Nothing here decides what is needed by
 * guessing — the required files are listed below and checked by
 * `missingRequired` before the package is built.
 */

// Verified against tesseract.js-core 7.0.0 (pinned through tesseract.js 7).
// When either is upgraded, re-check that file names did not change or new
// core variants did not appear: an added variant would be pruned silently and
// fail on a CPU whose SIMD path the build machine never exercised.
const LSTM_CORES = [
  "tesseract-core-lstm.js",
  "tesseract-core-lstm.wasm",
  "tesseract-core-simd-lstm.js",
  "tesseract-core-simd-lstm.wasm",
  "tesseract-core-relaxedsimd-lstm.js",
  "tesseract-core-relaxedsimd-lstm.wasm",
];

const TESSERACT_CORE_KEEP = new Set([
  "package.json",
  "index.js",
  "LICENSE",
  "README.md",
  ...LSTM_CORES,
]);

function removeIfExists(depsDir, relativePath, removed) {
  const full = join(depsDir, ...relativePath.split("/"));
  if (!existsSync(full)) return;
  rmSync(full, { recursive: true, force: true });
  removed.push(relativePath);
}

/**
 * Removes the unneeded files and directories under one dependency tree.
 * Paths that do not exist (the server tree has no tesseract packages) are
 * skipped. Returns the removed paths relative to `depsDir`, POSIX style,
 * sorted.
 *
 * @param {string} depsDir
 * @param {{ platform?: string; arch?: string }} [target]
 * @returns {string[]}
 */
export function pruneDeps(depsDir, target = {}) {
  const platform = target.platform ?? process.platform;
  const arch = target.arch ?? process.arch;
  const removed = [];

  removeIfExists(depsDir, "@tesseract.js-data/eng/4.0.0", removed);
  removeIfExists(depsDir, "@img/sharp-wasm32", removed);

  // Next traces the native module into `.next/node_modules` under a hashed
  // folder name (`better-sqlite3-<hash>`); both copies carry every platform.
  const packageDirs = existsSync(depsDir)
    ? readdirSync(depsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^better-sqlite3(-[0-9a-f]+)?$/.test(entry.name))
        .map((entry) => entry.name)
    : [];
  for (const packageDir of packageDirs) {
    removeIfExists(depsDir, `${packageDir}/deps`, removed);
    removeIfExists(depsDir, `${packageDir}/src`, removed);
    removeIfExists(depsDir, `${packageDir}/binding.gyp`, removed);
    const prebuilds = join(depsDir, packageDir, "prebuilds");
    if (existsSync(prebuilds)) {
      const keep = `${platform}-${arch}.node`;
      for (const entry of readdirSync(prebuilds)) {
        if (entry !== keep) {
          removeIfExists(depsDir, `${packageDir}/prebuilds/${entry}`, removed);
        }
      }
    }
  }

  const core = join(depsDir, "tesseract.js-core");
  if (existsSync(core)) {
    for (const entry of readdirSync(core)) {
      if (!TESSERACT_CORE_KEEP.has(entry)) {
        removeIfExists(depsDir, `tesseract.js-core/${entry}`, removed);
      }
    }
  }

  return removed.sort();
}

/**
 * Lists the required files that are absent from a pruned dependency tree.
 * `kind` is `"next"` for the server tree or `"sync"` for the crawl tree.
 *
 * @param {string} depsDir
 * @param {"next" | "sync"} kind
 * @param {{ platform?: string; arch?: string }} [target]
 * @returns {string[]}
 */
export function missingRequired(depsDir, kind, target = {}) {
  const platform = target.platform ?? process.platform;
  const arch = target.arch ?? process.arch;

  const required = [
    "better-sqlite3/package.json",
    "better-sqlite3/lib/index.js",
    `better-sqlite3/prebuilds/${platform}-${arch}.node`,
    "sharp/package.json",
  ];
  if (kind === "sync") {
    required.push(
      "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
      "tesseract.js-core/package.json",
      ...LSTM_CORES.map((file) => `tesseract.js-core/${file}`),
    );
  }

  return required.filter((relativePath) => {
    const full = join(depsDir, ...relativePath.split("/"));
    return !existsSync(full);
  });
}
