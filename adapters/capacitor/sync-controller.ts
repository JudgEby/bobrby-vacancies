import { AppDataError } from "../../app/_data/app-data";
import { holdsLock } from "../../core/domain/sync";
import type { HashPort } from "../../core/ports/hash";
import type { HttpPort } from "../../core/ports/http";
import type { OcrEngine } from "../../core/ports/ocr";
import type { Repositories } from "../../core/ports/repositories";
import { runSync, type RunSyncDeps } from "../../core/use-cases/sync";
import { OCR_ENGINE_WASM } from "./ocr-key";

export interface SyncControllerDeps {
  repos: Repositories;
  http: HttpPort;
  hash: HashPort;
  createEngine: () => OcrEngine;
  now?: () => Date;
  log?: (line: string) => void;
  /** A test replaces the politeness delays; production waits between pages. */
  sleep?: RunSyncDeps["sleep"];
}

export interface SyncController {
  start(): Promise<{ pid: number | null }>;
  isRunning(): boolean;
  whenIdle(): Promise<void>;
}

/**
 * Starts the shared crawl inside the open app. There is no child process: the
 * run's own `sync_runs` row is still the lock (one crawl at a time), and the
 * promise lives until the crawl finishes or the app is killed. `pid` is null.
 */
export function createSyncController(deps: SyncControllerDeps): SyncController {
  const now = deps.now ?? ((): Date => new Date());
  let active: Promise<void> | null = null;
  let starting = false;

  return {
    isRunning(): boolean {
      return active !== null || starting;
    },

    async whenIdle(): Promise<void> {
      if (active !== null) await active;
    },

    async start(): Promise<{ pid: number | null }> {
      if (active !== null || starting) throw new AppDataError(409, "sync already running");
      starting = true;
      try {
        const current = await deps.repos.syncRuns.getCurrent();
        if (current !== null && holdsLock(current, now())) {
          throw new AppDataError(409, "sync already running");
        }
        const run = runSync(deps.repos, {
          http: deps.http,
          hash: deps.hash,
          pid: null,
          now: deps.now,
          log: deps.log,
          sleep: deps.sleep,
          ocr: { createEngine: deps.createEngine, engineVersion: OCR_ENGINE_WASM },
        }).then(
          (result) => {
            deps.log?.(`sync ${result.status}: ${result.pagesDone} pages, ${result.found} found`);
          },
          (error: unknown) => {
            deps.log?.(`sync error: ${error instanceof Error ? error.message : String(error)}`);
          },
        );
        active = run;
        void run.finally(() => {
          if (active === run) active = null;
        });
        return { pid: null };
      } finally {
        starting = false;
      }
    },
  };
}
