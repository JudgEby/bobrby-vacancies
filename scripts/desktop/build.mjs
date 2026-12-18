import { execSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import sharp from "sharp";

import { missingRequired, pruneDeps } from "./prune.mjs";

/**
 * `npm run desktop:build`: a Next.js standalone server, the crawl bundle with
 * its own dependency tree, the Electron main process and the installers.
 *
 * The crawl gets its own `node_modules` instead of sharing the server's: the
 * two are started by different Node copies (the server by Electron in its Node
 * role, the crawl the same way) and pinning a small tree per concern keeps
 * Next's file tracing from having to know about Tesseract workers and sharp
 * binaries. The price is one extra `npm install` per release build.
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
];
for (const relativePath of mustExist) {
  if (!existsSync(join(unpacked, ...relativePath.split("/")))) {
    throw new Error(`the package is missing ${relativePath}`);
  }
}

const mustBeGone = [
    "resources/sync/deps/@tesseract.js-data/eng/4.0.0",
    "resources/sync/deps/@img/sharp-wasm32",
    "resources/next/deps/@img/sharp-wasm32",
    "resources/sync/deps/tesseract.js-core/tesseract-core-lstm.wasm",
    "resources/sync/deps/better-sqlite3/prebuilds/linux-x64.node",
  ];
  for (const relativePath of mustBeGone) {
    if (existsSync(join(unpacked, ...relativePath.split("/")))) {
      throw new Error(`the package still contains ${relativePath}`);
    }
  }

  // Next traces better-sqlite3 into `.next/node_modules/better-sqlite3-<hash>`
  // as well; that copy is pruned too and must keep only the target prebuild.
  const tracedRoot = join(unpacked, "resources", "next", ".next", "node_modules");
  const keepPrebuild = `${target.platform}-${target.arch}.node`;
  if (existsSync(tracedRoot)) {
    for (const entry of readdirSync(tracedRoot)) {
      if (!entry.startsWith("better-sqlite3-")) continue;
      const prebuilds = join(tracedRoot, entry, "prebuilds");
      if (!existsSync(join(prebuilds, keepPrebuild))) {
        throw new Error(`the traced ${entry} lost its ${keepPrebuild} prebuild`);
      }
      const others = readdirSync(prebuilds).filter((name) => name !== keepPrebuild);
      if (others.length > 0) {
        throw new Error(`the traced ${entry} still has other prebuilds: ${others.join(", ")}`);
      }
    }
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

console.log("desktop: next build");
run("npm run build");

console.log("desktop: copying the standalone server");
const standalone = join(root, ".next", "standalone");
if (!existsSync(join(standalone, "server.js"))) {
  throw new Error("next build produced no .next/standalone/server.js");
}
// On Windows Next may link traced modules as junctions into the project's
// node_modules; the packager cannot read through them and the link target is an
// absolute path. Copying with dereference gives a plain, relocatable folder.
const staged = join(out, "next");
cpSync(standalone, staged, { recursive: true, dereference: true });
// The packager's `!node_modules/**` filter also strips extraResources, so the
// server's tree is renamed and found through NODE_PATH (see electron/main.ts).
const stagedModules = join(staged, "node_modules");
if (existsSync(stagedModules)) renameSync(stagedModules, join(staged, "deps"));
cpSync(join(root, ".next", "static"), join(staged, ".next", "static"), {
  recursive: true,
});
if (existsSync(join(root, "public"))) {
  cpSync(join(root, "public"), join(staged, "public"), { recursive: true });
}

// Next traced `data/` as a runtime file, and the owner's real database must
// never travel into an installer; the packaged app creates an empty one on its
// first launch. The check below turns a regression into a failed build, not a
// leaked file.
rmSync(join(staged, "data"), { recursive: true, force: true });
const leaked = findDatabaseFiles(staged);
if (leaked.length > 0) {
  throw new Error(`the packaged tree contains database files: ${leaked.join(", ")}`);
}

const removedNext = [
  ...pruneDeps(join(staged, "deps"), target),
  ...pruneDeps(join(staged, ".next", "node_modules"), target),
];
console.log(`desktop: pruned ${removedNext.length} entries from next deps`);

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
// process sets for the server and the crawl inherits.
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
await build({
  entryPoints: [join(root, "electron", "main.ts")],
  outfile: join(out, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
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

assertRequired(join(staged, "deps"), "next");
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
        // Same order `buildSyncSpawn()` gives the real crawl: its own tree
        // first, then the server's traced tree.
        NODE_PATH: [
          join(unpacked, "resources", "sync", "deps"),
          join(unpacked, "resources", "next", "deps"),
        ].join(delimiter),
      },
      encoding: "utf8",
      timeout: 120_000,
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

const installer = join(out, "release", `Bobrby-Vacancies-Setup-${pkg.version}.exe`);
const zip = join(out, "release", `Bobrby-Vacancies-${pkg.version}-win-x64.zip`);
console.log(
  `desktop: sizes — installer ${toMb(sizeBytes(installer))}, ` +
    `portable zip ${toMb(sizeBytes(zip))}, unpacked ${toMb(sizeBytes(unpacked))}`,
);
console.log(`desktop: done — see ${join(out, "release")}`);
