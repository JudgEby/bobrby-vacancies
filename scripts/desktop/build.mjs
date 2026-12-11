import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import sharp from "sharp";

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

function run(command, cwd = root) {
  execSync(command, { cwd, stdio: "inherit" });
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
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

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

console.log("desktop: rendering the icon");
await sharp(join(root, "app", "icon.svg")).resize(256, 256).png().toFile(join(out, "icon.png"));

console.log("desktop: writing the portable marker");
writeFileSync(join(out, "portable.marker"), "");

console.log("desktop: electron-builder: installer");
run("npx electron-builder --config electron-builder.yml --win --x64");

console.log("desktop: electron-builder: portable zip");
run("npx electron-builder --config electron-builder.portable.yml --win --x64");

console.log(`desktop: done — see ${join(out, "release")}`);
