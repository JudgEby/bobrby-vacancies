import Module, { createRequire } from "node:module";
import { delimiter, join } from "node:path";

/**
 * Packaged main-process resolution of `better-sqlite3`.
 *
 * electron-builder strips `node_modules` from the app, and the crawl's own
 * dependency tree lives at `resources/sync/deps`. Node reads `NODE_PATH` only
 * at startup, so `_initPaths()` rebuilds the lookup list after the folder is
 * added; the require then finds `better-sqlite3` and its sibling packages.
 */
const resourcesPath =
  (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? "";
const depsDir = join(resourcesPath, "sync", "deps");
const existing = (process.env.NODE_PATH ?? "").split(delimiter).filter(Boolean);
if (!existing.includes(depsDir)) {
  process.env.NODE_PATH = [depsDir, ...existing].join(delimiter);
}
(Module as unknown as { _initPaths(): void })._initPaths();

const Database = createRequire(__filename)("better-sqlite3") as typeof import("better-sqlite3");

export default Database;
