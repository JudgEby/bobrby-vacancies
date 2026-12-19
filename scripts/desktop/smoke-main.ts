/**
 * Post-package smoke test for the packaged main process's SQLite resolution.
 *
 * Bundled with the same `better-sqlite3` alias as `main.cjs` and run by the
 * packaged Electron binary in its Node role with `NODE_PATH` cleared: the
 * `packaged-better-sqlite3` shim itself must add `resources/sync/deps` and
 * rebuild Node's module lookup paths at runtime.
 */
import Database from "better-sqlite3";

function main(): void {
  const db = new Database(":memory:");
  try {
    const row = db.prepare("SELECT 1 AS ok").get() as { ok: number };
    if (row.ok !== 1) throw new Error("sqlite answered an unexpected value");
  } finally {
    db.close();
  }
  console.log("smoke-main: ok");
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exit(1);
}
