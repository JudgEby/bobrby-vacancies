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

// Verified against tesseract.js 7.0.0 / tesseract.js-core 7.0.0. Its node
// worker passes `lstmOnly` as a boolean to `getCore`, which compares it with
// the numeric OEM constants, so the comparison never matches and it always
// requires the three non-LSTM cores. The LSTM variants are never loaded there
// and are pruned; when either package is upgraded, re-check the node worker's
// core selection before trusting this list.
const TESSERACT_CORES = [
  "tesseract-core.js",
  "tesseract-core.wasm",
  "tesseract-core-simd.js",
  "tesseract-core-simd.wasm",
  "tesseract-core-relaxedsimd.js",
  "tesseract-core-relaxedsimd.wasm",
];

const TESSERACT_CORE_KEEP = new Set([
  "package.json",
  "index.js",
  "LICENSE",
  "README.md",
  ...TESSERACT_CORES,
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
 * @param {{ platform: string; arch: string }} target required: the packaging
 *   target is known where the build calls this, and defaulting to the machine
 *   running the check would validate another platform's sharp package.
 * @returns {string[]}
 */
export function missingRequired(depsDir, kind, target) {
  if (target === undefined || target === null) {
    throw new Error("missingRequired: target ({ platform, arch }) is required");
  }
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
      ...TESSERACT_CORES.map((file) => `tesseract.js-core/${file}`),
    );
  }

  return required.filter((relativePath) => {
    const full = join(depsDir, ...relativePath.split("/"));
    return !existsSync(full);
  }).concat(kind === "sync" ? missingSharpNative(depsDir, platform, arch) : []);
}

/**
 * The sharp `.node` binary and its libvips libraries must both sit in the
 * crawl's `@img/sharp-<platform>-<arch>/lib`. Checking `sharp/package.json`
 * alone once passed a package whose native half could not load.
 */
function missingSharpNative(depsDir, platform, arch) {
  const packageName = `@img/sharp-${platform}-${arch}`;
  const lib = join(depsDir, "@img", `sharp-${platform}-${arch}`, "lib");
  const entries = existsSync(lib) ? readdirSync(lib) : [];
  const librarySuffix = platform === "win32" ? ".dll" : platform === "darwin" ? ".dylib" : ".so";
  const missing = [];

  if (!entries.some((name) => name.endsWith(".node"))) {
    missing.push(`${packageName}/lib/sharp-${platform}-${arch}-*.node`);
  }
  const hasLibrary = entries.some((name) =>
    platform === "linux"
      ? /^libvips.*\.so(\.|$)/.test(name)
      : name.startsWith("libvips") && name.toLowerCase().endsWith(librarySuffix),
  );
  if (!hasLibrary) {
    missing.push(`${packageName}/lib/libvips*${librarySuffix}`);
  }
  return missing;
}
