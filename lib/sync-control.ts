import type Database from "better-sqlite3";
import { spawn, type SpawnOptions } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { resolveDataDir } from "./db";
import { isAutoSyncEnabled } from "./settings";
import {
  finishSyncRun,
  getCurrentSyncRun,
  getLastCompletedSyncRun,
  getLastSyncRun,
  STALE_LOCK_MINUTES,
  type SyncRun,
} from "./sync-runs";

/** Data older than this makes the list start a crawl by itself. */
export const AUTO_SYNC_INTERVAL_HOURS = 12;

/** After any finished run the automatic crawl waits this long before the next. */
export const AUTO_SYNC_RETRY_MINUTES = 15;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** A crawl whose heartbeat is younger than this still owns the lock. */
function holdsLock(run: SyncRun, now: Date): boolean {
  return (now.getTime() - Date.parse(run.heartbeatAt)) / MINUTE_MS < STALE_LOCK_MINUTES;
}

/**
 * Whether the list should start a crawl on its own right now.
 *
 * Fresh means the newest `ok` or `partial` run: a partial pass still refreshed
 * every page that answered, and treating it as stale would restart the crawl on
 * every page load while one page stays broken. A finished failed run buys a
 * pause, so a site that is down is not asked again every few seconds.
 */
export function shouldAutoSync(db: Database.Database, now: Date = new Date(), enabled?: boolean): boolean {
  const allowed = enabled ?? isAutoSyncEnabled(db);
  if (!allowed) return false;

  const current = getCurrentSyncRun(db);
  if (current !== null && holdsLock(current, now)) return false;

  const newest = getLastSyncRun(db);
  if (newest !== null && newest.finishedAt !== null) {
    const silent = (now.getTime() - Date.parse(newest.finishedAt)) / MINUTE_MS;
    if (silent < AUTO_SYNC_RETRY_MINUTES) return false;
  }

  const completed = getLastCompletedSyncRun(db);
  if (completed !== null && completed.finishedAt !== null) {
    const age = (now.getTime() - Date.parse(completed.finishedAt)) / HOUR_MS;
    return age >= AUTO_SYNC_INTERVAL_HOURS;
  }

  return true;
}

/** Starts the crawl and returns its process number, or throws. */
export type SyncLauncher = () => number | null;

export type StartSyncResult =
  | { started: true; pid: number | null }
  | { started: false; reason: "locked"; currentRunId: number }
  | { started: false; reason: "error"; error: string };

/** Where the child's stderr lands; `stdio: "ignore"` alone would swallow it. */
export function stderrLogPath(dataDir: string = resolveDataDir()): string {
  return join(dataDir, "sync.stderr.log");
}

/** Compares two path entries the way this platform's filesystem does. */
function samePathEntry(a: string, b: string): boolean {
  const clean = (value: string): string => value.replace(/[\\/]+$/, "");
  if (process.platform === "win32") {
    return (
      clean(a).replace(/\//g, "\\").toLowerCase() ===
      clean(b).replace(/\//g, "\\").toLowerCase()
    );
  }
  return clean(a) === clean(b);
}

/** Everything needed to start the crawl, decided without starting it. */
export interface SyncSpawn {
  command: string;
  args: string[];
  env: Partial<NodeJS.ProcessEnv>;
  cwd: string;
}

/**
 * The command of the crawl. In development it is the TypeScript entry point
 * run through `tsx`, the same command `npm run sync` uses. A packaged app has
 * no `tsx` and no sources: the build writes a bundle and passes its path in
 * `BOBRBY_SYNC_ENTRY`. `ELECTRON_RUN_AS_NODE` makes `electron.exe` behave as a
 * plain Node process, so the bundle runs on the Node inside the app.
 *
 * The bundled crawl gets its own `deps` folder first in `NODE_PATH`. The
 * server's traced `sharp` comes earlier in the inherited path but Next copied
 * only its `.node`, without the libvips libraries beside it, so importing
 * sharp from there kills the child before it can write its run row.
 */
export function buildSyncSpawn(
  env: Partial<NodeJS.ProcessEnv> = process.env,
  cwd: string = process.cwd(),
): SyncSpawn {
  const bundled = env.BOBRBY_SYNC_ENTRY;
  if (bundled !== undefined && bundled !== "") {
    const ownDeps = join(dirname(bundled), "deps");
    const inherited = (env.NODE_PATH ?? "")
      .split(delimiter)
      .filter((entry) => entry !== "" && !samePathEntry(entry, ownDeps));
    return {
      command: process.execPath,
      args: [bundled],
      env: {
        ...env,
        ELECTRON_RUN_AS_NODE: "1",
        NODE_PATH: [ownDeps, ...inherited].join(delimiter),
      },
      cwd,
    };
  }
  return {
    command: process.execPath,
    args: ["--import", "tsx", "scripts/sync.ts"],
    env,
    cwd,
  };
}

/**
 * The detached crawl: its own process group, no pipes, so neither a Next.js
 * reload nor a closed terminal can kill it, and a run outlives the request that
 * started it. `--import tsx` runs the TypeScript entry point without a build
 * step; the command is the same one `npm run sync` uses. stderr goes to a file
 * because a child that dies before writing its run row leaves no other trace.
 */
export function spawnSyncProcess(): number | null {
  let stderr: number | "ignore" = "ignore";
  try {
    stderr = openSync(stderrLogPath(), "a");
  } catch {
    // No writable `data/`: a silent child is worse than none, but not fatal.
  }

  try {
    const spawnOptions = buildSyncSpawn();
    const options: SpawnOptions = {
      cwd: spawnOptions.cwd,
      detached: true,
      stdio: ["ignore", "ignore", stderr],
      windowsHide: true,
      env: spawnOptions.env as NodeJS.ProcessEnv,
    };
    const child = spawn(spawnOptions.command, spawnOptions.args, options);
    child.unref();
    return child.pid ?? null;
  } finally {
    // The child holds its own copy of the descriptor.
    if (typeof stderr === "number") closeSync(stderr);
  }
}

/**
 * Starts a crawl unless one already holds the lock.
 *
 * The lock is checked here to answer a second press with a clear message before
 * a process is paid for; the database lock inside the child stays the real
 * guard, because two presses a moment apart both pass this check.
 */
export function startSync(
  db: Database.Database,
  deps: { launch?: SyncLauncher; now?: Date } = {},
): StartSyncResult {
  const now = deps.now ?? new Date();
  const launch = deps.launch ?? spawnSyncProcess;

  const current = getCurrentSyncRun(db);
  if (current !== null && holdsLock(current, now)) {
    return { started: false, reason: "locked", currentRunId: current.id };
  }

  try {
    return { started: true, pid: launch() };
  } catch (error) {
    return {
      started: false,
      reason: "error",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * The HTTP shape of a start request, kept next to `startSync` so the mapping is
 * tested without starting a real crawl: 202 accepted, 409 already running, 500
 * the process could not start.
 */
export function startSyncResponse(
  db: Database.Database,
  launch: SyncLauncher = spawnSyncProcess,
  now: Date = new Date(),
): Response {
  const result = startSync(db, { launch, now });
  if (result.started) return Response.json({ ok: true, pid: result.pid }, { status: 202 });
  if (result.reason === "locked") {
    return Response.json({ error: "sync already running", currentRunId: result.currentRunId }, { status: 409 });
  }
  return Response.json({ error: result.error }, { status: 500 });
}

/** A crawl that was stopped on purpose: what was running and whether it was stopped. */
export interface CancelResult {
  cancelled: boolean;
  pid: number | null;
}

/** Stops a process by number; `true` when the signal was delivered. */
function killProcess(pid: number): boolean {
  try {
    process.kill(pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops the crawl that holds the lock, for the desktop app's quit path.
 *
 * Killing the child alone is not enough: its `sync_runs` row would keep the
 * lock for up to `STALE_LOCK_MINUTES`, and the next launch would answer
 * «Сбор уже идёт» for half an hour. So the row is closed as failed in the same
 * call, which also makes the next launch free to start again. A run whose
 * heartbeat already stopped is left alone: it is not holding anything.
 */
export function cancelSync(
  db: Database.Database,
  deps: { kill?: (pid: number) => boolean; now?: Date } = {},
): CancelResult {
  const now = deps.now ?? new Date();
  const kill = deps.kill ?? killProcess;
  const current = getCurrentSyncRun(db);

  if (current === null || !holdsLock(current, now)) {
    return { cancelled: false, pid: null };
  }

  if (current.pid !== null) kill(current.pid);
  finishSyncRun(
    db,
    current.id,
    "failed",
    { error: "cancelled: the program is closing" },
    now,
  );
  return { cancelled: true, pid: current.pid };
}

/** Everything the sync panel and its polling route need, read in one place. */
export interface SyncStatus {
  autoSyncEnabled: boolean;
  /** The switch is on and the data is due: the page starts a crawl on load. */
  autoSyncDue: boolean;
  current: SyncRun | null;
  last: SyncRun | null;
  lastCompleted: SyncRun | null;
}

export function buildSyncStatus(db: Database.Database, now: Date = new Date()): SyncStatus {
  const autoSyncEnabled = isAutoSyncEnabled(db);
  const running = getCurrentSyncRun(db);
  return {
    autoSyncEnabled,
    autoSyncDue: shouldAutoSync(db, now, autoSyncEnabled),
    // A run whose heartbeat stopped is dead whatever its row says: showing it
    // as current would freeze the button and the bar for good.
    current: running !== null && holdsLock(running, now) ? running : null,
    last: getLastSyncRun(db),
    lastCompleted: getLastCompletedSyncRun(db),
  };
}
