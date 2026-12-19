import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

/**
 * `npm run desktop:dev`: bundle the Electron main process and open the app
 * against the Next.js dev server on http://localhost:3000, so a change to the
 * interface does not need a full packaged build.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const outfile = join(root, "build", "desktop", "main.cjs");
const devUrl = "http://localhost:3000";

mkdirSync(dirname(outfile), { recursive: true });

await build({
  entryPoints: [join(root, "electron", "main.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  // Development runs from inside the repository, so the main process resolves
  // better-sqlite3 from the project's own node_modules.
  external: ["electron", "better-sqlite3"],
  logLevel: "info",
});

try {
  await build({
    entryPoints: [join(root, "electron", "preload.ts")],
    outfile: join(root, "build", "desktop", "preload.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron"],
    logLevel: "info",
  });

  const response = await fetch(devUrl, { signal: AbortSignal.timeout(2_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
} catch {
  console.log("Start `npm run dev` in another terminal, then try again.");
  process.exit(1);
}

const require = createRequire(import.meta.url);
const electronPath = require("electron");
const child = spawn(electronPath, [outfile], {
  stdio: "inherit",
  cwd: root,
  env: { ...process.env, BOBRBY_DEV_URL: devUrl },
});
child.on("exit", (code) => process.exit(code ?? 0));
