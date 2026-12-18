import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { RELEASES_LATEST_URL, pickUpdate, type UpdateOffer } from "../lib/update-release";
import {
  initialUpdateState,
  type UpdateFlavor,
  type UpdateState,
} from "../lib/update-types";
import {
  UpdateCancelledError,
  UpdateStepError,
  downloadUpdateAsset,
} from "./update-download";
import {
  helperArguments,
  runHelperDetached,
  writeHelperScript,
  type HelperSpec,
} from "./update-helper";
import { STAGING_PREFIX, extractZip, validatePortableTree } from "./update-stage";

const CHECK_TIMEOUT_MS = 15_000;
const PROGRESS_INTERVAL_MS = 100;

export interface UpdaterDeps {
  currentVersion: string;
  flavor: UpdateFlavor;
  /** Where downloads, helper scripts and logs go, e.g. `<temp>/bobrby-vacancies-update`. */
  tempRoot: string;
  /** The running exe (`app.getPath("exe")`): its folder is the app folder when portable. */
  exePath: string;
  /** Asks Electron to close the app after the helper was started. */
  quit: () => void | Promise<void>;
  /** Whether a crawl currently holds the sync lock. */
  crawlRunning: () => Promise<boolean> | boolean;
  onChange?: (state: UpdateState) => void;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  makeId?: () => string;
  extractZip?: (zipPath: string, destination: string) => Promise<void>;
  launchHelper?: (args: string[]) => Promise<void>;
  /** How long the portable helper watches the new process before deleting the backup. */
  watchSeconds?: number;
}

export interface Updater {
  getState(): UpdateState;
  check(options?: { silent?: boolean }): Promise<UpdateState>;
  downloadAndInstall(): Promise<UpdateState>;
  cancel(): void;
  dismiss(): UpdateState;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Creates the update engine around one app run.
 *
 * The flow is one state machine: a check asks GitHub's latest release and
 * offers the matching asset; installing first refuses while a crawl runs,
 * downloads and hashes the asset, unpacks and validates the portable tree,
 * writes the PowerShell helper, starts it detached and only then asks the app
 * to quit. Any failure before the helper starts leaves the app running and
 * reports a code the dialog turns into a plain sentence; Cancel restores the
 * available offer. When the check fails silently (the startup check) the
 * previous state is kept so an offline launch looks normal.
 */
export function createUpdater(deps: UpdaterDeps): Updater {
  const now = deps.now ?? (() => new Date());
  const makeId = deps.makeId ?? (() => randomUUID());
  const launchHelper = deps.launchHelper ?? runHelperDetached;
  const extract = deps.extractZip ?? extractZip;

  let state = initialUpdateState(deps.currentVersion);
  let offer: UpdateOffer | null = null;
  let checkPromise: Promise<UpdateState> | null = null;
  let checkWantedManual = false;
  let installPromise: Promise<UpdateState> | null = null;
  let downloadAbort: AbortController | null = null;

  function emit(patch: Partial<UpdateState>): void {
    state = { ...state, ...patch };
    deps.onChange?.(state);
  }

  async function crawlActive(): Promise<boolean> {
    try {
      return await deps.crawlRunning();
    } catch {
      // A status probe that failed never traps the update behind an error.
      return false;
    }
  }

  function check(options: { silent?: boolean } = {}): Promise<UpdateState> {
    const silent = options.silent === true;
    if (state.phase === "downloading" || state.phase === "installing") {
      return Promise.resolve(state);
    }
    if (checkPromise !== null) {
      if (!silent) checkWantedManual = true;
      return checkPromise;
    }
    if (checkPromise === null) checkWantedManual = !silent;

    const run = (async (): Promise<UpdateState> => {
      const before = state;
      const beforeOffer = offer;
      emit({ phase: "checking", error: null });
      try {
        const fetchImpl = deps.fetchImpl ?? fetch;
        const response = await fetchImpl(RELEASES_LATEST_URL, {
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
          redirect: "follow",
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "BobrbyVacancies-Updater",
          },
        });
        if (!response.ok) {
          throw new UpdateStepError("network", `GitHub answered HTTP ${response.status}`);
        }
        let payload: unknown;
        try {
          payload = await response.json();
        } catch (error) {
          throw new UpdateStepError("network", "GitHub's answer is not JSON", { cause: error });
        }
        const result = pickUpdate(deps.currentVersion, payload, deps.flavor);
        if (result.kind === "available") {
          offer = result.offer;
          const dismissed =
            before.latestVersion === result.offer.version ? before.dismissed : false;
          emit({
            phase: "available",
            latestVersion: result.offer.version,
            notes: result.offer.notes,
            receivedBytes: 0,
            totalBytes: result.offer.asset.size,
            error: null,
            dismissed,
          });
        } else if (result.kind === "up-to-date") {
          offer = null;
          emit({
            phase: "upToDate",
            latestVersion: null,
            notes: "",
            receivedBytes: 0,
            totalBytes: 0,
            error: null,
            dismissed: false,
          });
        } else {
          offer = null;
          emit({
            phase: "error",
            latestVersion: result.version,
            notes: "",
            receivedBytes: 0,
            totalBytes: 0,
            error: {
              code: "no-asset",
              retry: "check",
              detail: `the release is missing a usable ${result.missing}`,
            },
            dismissed: false,
          });
        }
      } catch (error) {
        if (silent && !checkWantedManual) {
          offer = beforeOffer;
          state = {
            ...before,
            phase: before.phase === "checking" ? "idle" : before.phase,
            error: null,
          };
          deps.onChange?.(state);
        } else {
          const code = error instanceof UpdateStepError ? error.code : "network";
          emit({
            phase: "error",
            error: { code, retry: "check", detail: describe(error) },
          });
        }
      }
      return state;
    })();

    checkPromise = run.finally(() => {
      checkPromise = null;
      checkWantedManual = false;
    });
    return checkPromise;
  }

  function downloadAndInstall(): Promise<UpdateState> {
    if (installPromise !== null) return installPromise;

    const currentOffer = offer;
    if (currentOffer === null) {
      if (
        state.phase === "idle" ||
        state.phase === "upToDate" ||
        (state.phase === "error" && state.error?.retry === "check")
      ) {
        return check();
      }
      return Promise.resolve(state);
    }
    if (
      state.phase !== "available" &&
      !(state.phase === "error" && state.error?.retry === "install")
    ) {
      return Promise.resolve(state);
    }

    const run = (async (): Promise<UpdateState> => {
      if (await crawlActive()) {
        emit({
          phase: "error",
          receivedBytes: 0,
          error: { code: "crawl-running", retry: "install" },
        });
        return state;
      }

      const attemptId = makeId();
      const attemptDir = join(deps.tempRoot, attemptId);
      mkdirSync(attemptDir, { recursive: true });
      const destination = join(attemptDir, currentOffer.asset.name);
      let stagingDir: string | null = null;

      const cleanupAttempt = (): void => {
        try {
          rmSync(attemptDir, { recursive: true, force: true });
        } catch {
          // Locked leftovers are removed by cleanupUpdateFiles on the next launch.
        }
        if (stagingDir !== null) {
          try {
            rmSync(stagingDir, { recursive: true, force: true });
          } catch {
            // Same: the next launch cleans the sibling staging folder.
          }
        }
        try {
          if (existsSync(deps.tempRoot) && readdirSync(deps.tempRoot).length === 0) {
            rmdirSync(deps.tempRoot);
          }
        } catch {
          // Another attempt or a lock keeps the empty folder; harmless.
        }
      };

      const abort = new AbortController();
      downloadAbort = abort;
      emit({
        phase: "downloading",
        latestVersion: currentOffer.version,
        notes: currentOffer.notes,
        receivedBytes: 0,
        totalBytes: currentOffer.asset.size,
        error: null,
      });

      let lastProgressAt = -Infinity;
      try {
        await downloadUpdateAsset({
          url: currentOffer.asset.url,
          destination,
          sha256: currentOffer.asset.sha256,
          expectedBytes: currentOffer.asset.size,
          fetchImpl: deps.fetchImpl,
          signal: abort.signal,
          onProgress: (received, total) => {
            if (state.phase !== "downloading") return;
            const at = now().getTime();
            const final = total > 0 && received >= total;
            if (!final && at - lastProgressAt < PROGRESS_INTERVAL_MS) return;
            lastProgressAt = at;
            emit({
              receivedBytes: received,
              totalBytes: total > 0 ? total : currentOffer.asset.size,
            });
          },
        });
      } catch (error) {
        cleanupAttempt();
        if (error instanceof UpdateCancelledError) {
          emit({
            phase: "available",
            receivedBytes: 0,
            totalBytes: currentOffer.asset.size,
            error: null,
          });
          return state;
        }
        const code = error instanceof UpdateStepError ? error.code : "download";
        emit({
          phase: "error",
          receivedBytes: 0,
          error: { code, retry: "install", detail: describe(error) },
        });
        return state;
      }

      try {
        if (deps.flavor === "portable") {
          const appDir = dirname(deps.exePath);
          stagingDir = join(dirname(appDir), STAGING_PREFIX + makeId());
          await extract(destination, stagingDir);
          validatePortableTree(stagingDir, currentOffer.version);
          // The extracted tree is all the helper needs; drop the archive early.
          rmSync(destination, { force: true });
        }

        if (await crawlActive()) {
          cleanupAttempt();
          emit({
            phase: "error",
            receivedBytes: 0,
            error: { code: "crawl-running", retry: "install" },
          });
          return state;
        }

        const scriptPath = writeHelperScript(attemptDir);
        const logPath = join(attemptDir, "apply.log");
        const spec: HelperSpec =
          deps.flavor === "installed"
            ? {
                mode: "installed",
                oldPid: process.pid,
                exePath: deps.exePath,
                installerPath: destination,
                logPath,
                ...(deps.watchSeconds === undefined ? {} : { watchSeconds: deps.watchSeconds }),
              }
            : {
                mode: "portable",
                oldPid: process.pid,
                exePath: deps.exePath,
                appDir: dirname(deps.exePath),
                stagingDir: stagingDir as string,
                logPath,
                ...(deps.watchSeconds === undefined ? {} : { watchSeconds: deps.watchSeconds }),
              };
        const args = helperArguments(scriptPath, spec);
        emit({
          phase: "installing",
          receivedBytes: state.totalBytes,
          totalBytes: currentOffer.asset.size,
          error: null,
        });
        await launchHelper(args);
      } catch (error) {
        cleanupAttempt();
        const code = error instanceof UpdateStepError ? error.code : "launch";
        emit({
          phase: "error",
          receivedBytes: 0,
          error: { code, retry: "install", detail: describe(error) },
        });
        return state;
      }

      await deps.quit();
      return state;
    })();

    installPromise = run.finally(() => {
      installPromise = null;
      downloadAbort = null;
    });
    return installPromise;
  }

  return {
    getState: () => state,
    check,
    downloadAndInstall,
    cancel: () => {
      downloadAbort?.abort();
    },
    dismiss: () => {
      if (state.phase === "available" && !state.dismissed) emit({ dismissed: true });
      return state;
    },
  };
}

/**
 * Removes leftovers of earlier update attempts: everything inside the app's
 * update temp folder, and stale sibling staging folders of a portable copy.
 * Called once on startup before a new updater runs; a folder that Windows
 * still holds is left for the next launch.
 */
export function cleanupUpdateFiles(tempRoot: string, portableAppDir?: string): void {
  try {
    if (existsSync(tempRoot)) {
      for (const entry of readdirSync(tempRoot)) {
        try {
          rmSync(join(tempRoot, entry), { recursive: true, force: true });
        } catch {
          // Still locked by a helper that is finishing; the next launch retries.
        }
      }
      try {
        rmSync(tempRoot, { recursive: true, force: true });
      } catch {
        // An empty or partly locked folder harms nothing.
      }
    }
  } catch {
    // Cleanup must never block startup.
  }

  if (portableAppDir === undefined) return;
  const parent = dirname(portableAppDir);
  let entries: string[] = [];
  try {
    entries = readdirSync(parent);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith(STAGING_PREFIX)) continue;
    const path = join(parent, entry);
    try {
      if (statSync(path).isDirectory()) rmSync(path, { recursive: true, force: true });
    } catch {
      // In use or already gone; harmless.
    }
  }
}
