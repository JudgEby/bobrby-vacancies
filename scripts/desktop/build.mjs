import { execSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import sharp from "sharp";

import { missingRequired, pruneDeps } from "./prune.mjs";

/**
 * `npm run desktop:build`: the static UI build, the crawl bundle with its own
 * dependency tree, the Electron main process and the installers.
 *
 * The window loads the static UI through the app's own `app://` scheme and the
 * main process answers its screens over IPC, using the better-sqlite3 that
 * comes with the crawl's dependency tree. The crawl gets its own dependency
 * tree because the two are started by different Node copies (the crawl by
 * Electron in its Node role) and pinning a small tree per concern keeps the
 * package explicit. The price is one `npm install` per release build.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const out = join(root, "build", "desktop");
const syncDir = join(out, "sync");

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

/** The electron-builder configs build Windows x64 only for now. */
const target = { platform: "win32", arch: "x64" };

function run(command, cwd = root) {
  execSync(command, { cwd, stdio: "inherit" });
}

/** Total bytes of a file or of every file under a directory. */
function sizeBytes(path) {
  if (!existsSync(path)) return 0;
  const info = statSync(path);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of readdirSync(path)) total += sizeBytes(join(path, entry));
  return total;
}

function toMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A pruned tree that lost a needed file must fail the build, not a launch. */
function assertRequired(depsDir, kind) {
  const missing = missingRequired(depsDir, kind, target);
  if (missing.length > 0) {
    throw new Error(`packaged ${kind} deps are missing: ${missing.join(", ")}`);
  }
}

/** What the unpacked package must look like after pruning and localization. */
function checkUnpacked(unpacked) {
  const locales = readdirSync(join(unpacked, "locales")).filter((name) => name.endsWith(".pak"));
  if (!locales.includes("ru.pak") || !locales.includes("en-US.pak")) {
    throw new Error(`the packaged locales lost ru or en-US: ${locales.join(", ")}`);
  }
  const extra = locales.filter((name) => name !== "ru.pak" && !name.startsWith("en-"));
  if (extra.length > 0) {
    throw new Error(`the packaged locales still hold other languages: ${extra.join(", ")}`);
  }

  const mustExist = [
    "resources/app/build/desktop/main.cjs",
    "resources/app/build/desktop/preload.cjs",
    "resources/web/index.html",
    "resources/sync/sync.cjs",
  ];
  for (const relativePath of mustExist) {
    if (!existsSync(join(unpacked, ...relativePath.split("/")))) {
      throw new Error(`the package is missing ${relativePath}`);
    }
  }

  const mustBeGone = [
    "resources/next",
    "resources/sync/deps/@tesseract.js-data/eng/4.0.0",
    "resources/sync/deps/@img/sharp-wasm32",
    "resources/sync/deps/tesseract.js-core/tesseract-core-lstm.wasm",
    "resources/sync/deps/better-sqlite3/prebuilds/linux-x64.node",
  ];
  for (const relativePath of mustBeGone) {
    if (existsSync(join(unpacked, ...relativePath.split("/")))) {
      throw new Error(`the package still contains ${relativePath}`);
    }
  }

  const leaked = findDatabaseFiles(join(unpacked, "resources", "web"));
  if (leaked.length > 0) {
    throw new Error(`the packaged web folder contains database files: ${leaked.join(", ")}`);
  }
}

/** The version actually installed here, so a release build pins what was tested. */
function installedVersion(name) {
  return JSON.parse(
    readFileSync(join(root, "node_modules", name, "package.json"), "utf8"),
  ).version;
}

function pin(...names) {
  const pinned = {};
  for (const name of names) pinned[name] = installedVersion(name);
  return pinned;
}

/** Every SQLite file under `dir`, so a build can refuse to ship the owner's data. */
function findDatabaseFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findDatabaseFiles(file));
    else if (/\.db(-wal|-shm)?$/.test(entry.name)) found.push(file);
  }
  return found;
}

console.log("desktop: cleaning");
// Empty `build/desktop` instead of removing the folder itself: antivirus or a
// shell may briefly hold `release/` (EBUSY on rmdir). Clearing its contents is
// enough — electron-builder writes into the existing folder.
function cleanDir(dir) {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory() && readdirSync(full).length === 0) {
      try {
        rmdirSync(full);
      } catch (error) {
        if (error.code === "EBUSY" || error.code === "EPERM") {
          console.warn(`desktop: keeping empty locked folder ${full}`);
          continue;
        }
        throw error;
      }
      continue;
    }
    // Antivirus can hold fresh artifacts for several seconds after a build.
    rmSync(full, { recursive: true, force: true, maxRetries: 30, retryDelay: 1000 });
  }
}
cleanDir(out);

console.log("desktop: building the static web UI");
run("npm run web:build");
const webSource = join(root, "build", "web");
if (!existsSync(join(webSource, "index.html"))) {
  throw new Error("web:build produced no build/web/index.html");
}
const stagedWeb = join(out, "web");
cpSync(webSource, stagedWeb, { recursive: true });
const leakedWeb = findDatabaseFiles(stagedWeb);
if (leakedWeb.length > 0) {
  throw new Error(`the packaged web folder contains database files: ${leakedWeb.join(", ")}`);
}

console.log("desktop: installing the crawl dependencies");
mkdirSync(syncDir, { recursive: true });
writeFileSync(
  join(syncDir, "package.json"),
  JSON.stringify(
    {
      name: "bobrby-sync",
      private: true,
      dependencies: pin(
        "better-sqlite3",
        "cheerio",
        "sharp",
        "tesseract.js",
        "@tesseract.js-data/eng",
      ),
    },
    null,
    2,
  ),
);
run("npm install --omit=dev --no-audit --no-fund", syncDir);

// The packager's `!node_modules/**` app filter also strips extraResources, so
// the crawl's tree is renamed: Node finds it through NODE_PATH, which the main
// process sets for itself and passes on to the crawl.
renameSync(join(syncDir, "node_modules"), join(syncDir, "deps"));

const removedSync = pruneDeps(join(syncDir, "deps"), target);
console.log(`desktop: pruned ${removedSync.length} entries from sync deps`);

console.log("desktop: bundling the crawl");
await build({
  entryPoints: [join(root, "scripts", "sync.ts")],
  outfile: join(syncDir, "sync.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["better-sqlite3", "sharp", "tesseract.js", "cheerio", "@tesseract.js-data/eng"],
  // `lib/ocr.ts` calls `createRequire(import.meta.url)`. In a CommonJS bundle
  // `import.meta` does not exist, and the child died with
  // "The argument 'filename' ... Received undefined" before it could write a
  // run row. The banner gives the bundle a real file URL.
  define: { "import.meta.url": "__bobrbyBundleUrl" },
  banner: {
    js: 'const __bobrbyBundleUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  logLevel: "info",
});

const syncBundle = readFileSync(join(syncDir, "sync.cjs"), "utf8");
if (syncBundle.includes("import_meta")) {
  throw new Error("sync.cjs still contains import.meta; a CommonJS bundle cannot run it");
}

console.log("desktop: bundling the Electron main process");
// The app package has no node_modules: main resolves better-sqlite3 from the
// crawl's dependency tree through the packaged shim.
await build({
  entryPoints: [join(root, "electron", "main.ts")],
  outfile: join(out, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  alias: { "better-sqlite3": join(root, "electron", "packaged-better-sqlite3.ts") },
  logLevel: "info",
});

console.log("desktop: bundling the Electron preload bridge");
await build({
  entryPoints: [join(root, "electron", "preload.ts")],
  outfile: join(out, "preload.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  logLevel: "info",
});

console.log("desktop: bundling the OCR smoke test");
// Staged outside the repository: a script under `build/` would resolve sharp
// from the project's own node_modules instead of the packaged tree, and so
// could pass while the shipped crawl cannot load its native module.
const smokeDir = mkdtempSync(join(tmpdir(), "bobrby-smoke-"));
await build({
  entryPoints: [join(root, "scripts", "desktop", "smoke-ocr.ts")],
  outfile: join(smokeDir, "smoke-ocr.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["better-sqlite3", "sharp", "tesseract.js", "cheerio", "@tesseract.js-data/eng"],
  define: { "import.meta.url": "__bobrbyBundleUrl" },
  banner: {
    js: 'const __bobrbyBundleUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  logLevel: "info",
});
if (readFileSync(join(smokeDir, "smoke-ocr.cjs"), "utf8").includes("import_meta")) {
  throw new Error("smoke-ocr.cjs still contains import.meta; a CommonJS bundle cannot run it");
}

console.log("desktop: bundling the packaged main SQLite smoke test");
await build({
  entryPoints: [join(root, "scripts", "desktop", "smoke-main.ts")],
  outfile: join(smokeDir, "smoke-main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  alias: { "better-sqlite3": join(root, "electron", "packaged-better-sqlite3.ts") },
  logLevel: "info",
});

assertRequired(join(syncDir, "deps"), "sync");

console.log("desktop: rendering the icon");
await sharp(join(root, "app", "icon.svg")).resize(256, 256).png().toFile(join(out, "icon.png"));

console.log("desktop: writing the portable marker");
writeFileSync(join(out, "portable.marker"), "");

console.log("desktop: electron-builder: installer");
run("npx electron-builder --config electron-builder.yml --win --x64");

console.log("desktop: electron-builder: portable zip");
run("npx electron-builder --config electron-builder.portable.yml --win --x64");

console.log("desktop: verifying the packaged app");
const unpacked = join(out, "release", "win-unpacked");
checkUnpacked(unpacked);

const expectedPhone = "+375296319585";
let smoke;
let mainSmoke;
try {
  smoke = spawnSync(
    join(unpacked, "Bobrby Vacancies.exe"),
    [
      join(smokeDir, "smoke-ocr.cjs"),
      join(root, "tests", "fixtures", "ocr-samples", "phone-01.png"),
      expectedPhone,
    ],
    {
      cwd: smokeDir,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        NODE_PATH: join(unpacked, "resources", "sync", "deps"),
      },
      encoding: "utf8",
      timeout: 120_000,
    },
  );
  mainSmoke = spawnSync(
    join(unpacked, "Bobrby Vacancies.exe"),
    [join(smokeDir, "smoke-main.cjs")],
    {
      cwd: smokeDir,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        // The shim itself must add resources/sync/deps and rebuild Node paths.
        NODE_PATH: "",
      },
      encoding: "utf8",
      timeout: 60_000,
    },
  );
} finally {
  rmSync(smokeDir, { recursive: true, force: true });
}
const smokeOut = `${smoke.stdout ?? ""}${smoke.stderr ?? ""}`.trim();
if (smoke.status !== 0 || !smokeOut.includes(`smoke: ok ${expectedPhone}`)) {
  throw new Error(`the packaged OCR smoke test failed (status ${smoke.status}): ${smokeOut}`);
}
console.log(`desktop: ${smokeOut.split(/\r?\n/).filter(Boolean).pop()}`);
const mainSmokeOut = `${mainSmoke.stdout ?? ""}${mainSmoke.stderr ?? ""}`.trim();
if (mainSmoke.status !== 0 || !mainSmokeOut.includes("smoke-main: ok")) {
  throw new Error(
    `the packaged main SQLite smoke test failed (status ${mainSmoke.status}): ${mainSmokeOut}`,
  );
}
console.log(`desktop: ${mainSmokeOut.split(/\r?\n/).filter(Boolean).pop()}`);

const installer = join(out, "release", `Bobrby-Vacancies-Setup-${pkg.version}.exe`);
const zip = join(out, "release", `Bobrby-Vacancies-${pkg.version}-win-x64.zip`);
console.log(
  `desktop: sizes — installer ${toMb(sizeBytes(installer))}, ` +
    `portable zip ${toMb(sizeBytes(zip))}, unpacked ${toMb(sizeBytes(unpacked))}`,
);
console.log(`desktop: done — see ${join(out, "release")}`);
