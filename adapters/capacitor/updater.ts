import { CapacitorHttp } from "@capacitor/core";

import { RELEASES_LATEST_URL, pickUpdate, type UpdateOffer } from "../../lib/update-release";
import {
  initialUpdateState,
  type BobrbyUpdaterBridge,
  type UpdateErrorCode,
  type UpdateState,
} from "../../lib/update-types";
import type {
  BobrbyUpdaterNative,
  UpdaterInstallResult,
  UpdaterProgressEvent,
} from "./updater-native";

const CHECK_TIMEOUT_MS = 15_000;
const INSTALL_TIMEOUT_MS = 15_000;
const PROGRESS_INTERVAL_MS = 100;
const RELEASE_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "BobrbyVacancies-Updater",
};

export interface UpdateFeedHttp {
  get(
    url: string,
    headers: Record<string, string>,
  ): Promise<{ status: number; data: unknown }>;
}

export interface CapacitorUpdaterDeps {
  currentVersion: string;
  syncRunning: () => Promise<boolean> | boolean;
  native: BobrbyUpdaterNative;
  http?: UpdateFeedHttp;
  now?: () => Date;
  /** How long to wait for the native installer call before showing a retryable error. */
  installTimeoutMs?: number;
}

export interface CapacitorUpdater extends BobrbyUpdaterBridge {
  startSilentCheck(): void;
  close(): Promise<void>;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withInstallTimeout(
  operation: Promise<UpdaterInstallResult>,
  timeoutMs: number,
): Promise<UpdaterInstallResult> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      operation,
      new Promise<UpdaterInstallResult>((resolve) => {
        timer = setTimeout(
          () =>
            resolve({
              ok: false,
              code: "launch",
              detail: "the installer did not answer in time",
            }),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function createCapacitorUpdateHttp(): UpdateFeedHttp {
  return {
    async get(url, headers) {
      const response = await CapacitorHttp.get({
        url,
        headers,
        connectTimeout: CHECK_TIMEOUT_MS,
        readTimeout: CHECK_TIMEOUT_MS,
      });
      return { status: response.status, data: response.data };
    },
  };
}

/**
 * The Android update engine, following the same visible flow as the desktop
 * one: check GitHub's latest release, offer the Android APK, download it into
 * the app cache while hashing it natively, verify it, then hand the verified
 * file to Android's package installer. Crawl protection, cancellation and the
 * state machine are shared in shape with `electron/updater.ts`, while the
 * transport and installation are Capacitor/native.
 */
export function createCapacitorUpdater(deps: CapacitorUpdaterDeps): CapacitorUpdater {
  const now = deps.now ?? ((): Date => new Date());
  const native = deps.native;
  const http = deps.http ?? createCapacitorUpdateHttp();
  const listeners = new Set<(state: UpdateState) => void>();

  let state = initialUpdateState(deps.currentVersion);
  let offer: UpdateOffer | null = null;
  let checkPromise: Promise<UpdateState> | null = null;
  let checkWantedManual = false;
  let installPromise: Promise<UpdateState> | null = null;
  let verified: { version: string; path: string } | null = null;
  let cancelRequested = false;
  let lastProgressAt = -Infinity;
  let closed = false;

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch {
        // A broken subscriber must not stop the updater.
      }
    }
  }

  function emit(patch: Partial<UpdateState>): void {
    state = { ...state, ...patch };
    notify();
  }

  function onProgress(event: UpdaterProgressEvent): void {
    if (state.phase !== "downloading") return;
    const at = now().getTime();
    const total = event.total > 0 ? event.total : (offer?.asset.size ?? 0);
    const final = total > 0 && event.received >= total;
    if (!final && at - lastProgressAt < PROGRESS_INTERVAL_MS) return;
    lastProgressAt = at;
    emit({ receivedBytes: event.received, totalBytes: total });
  }

  const progressHandle = Promise.resolve(native.addListener("progress", onProgress)).catch(
    () => ({ remove: async () => {} }),
  );

  async function crawlActive(): Promise<boolean> {
    try {
      return await deps.syncRunning();
    } catch {
      // A probe that failed never traps an update behind an error.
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
    checkWantedManual = !silent;

    const run = (async (): Promise<UpdateState> => {
      const before = state;
      const beforeOffer = offer;
      emit({ phase: "checking", error: null });
      try {
        const response = await http.get(RELEASES_LATEST_URL, { ...RELEASE_HEADERS });
        if (response.status < 200 || response.status >= 300) {
          const error = new Error(`GitHub answered HTTP ${response.status}`);
          (error as Error & { code?: UpdateErrorCode }).code = "network";
          throw error;
        }
        let payload: unknown = response.data;
        if (typeof payload === "string") {
          try {
            payload = JSON.parse(payload);
          } catch (error) {
            const parseError = new Error("GitHub's answer is not JSON", { cause: error });
            (parseError as Error & { code?: UpdateErrorCode }).code = "network";
            throw parseError;
          }
        }
        const result = pickUpdate(deps.currentVersion, payload, "android");
        if (result.kind === "available") {
          offer = result.offer;
          if (verified !== null && verified.version !== result.offer.version) verified = null;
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
          verified = null;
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
          verified = null;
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
          notify();
        } else {
          emit({
            phase: "error",
            error: { code: "network", retry: "check", detail: describe(error) },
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

      try {
        let path =
          verified !== null && verified.version === currentOffer.version ? verified.path : null;

        if (path === null) {
          cancelRequested = false;
          lastProgressAt = -Infinity;
          emit({
            phase: "downloading",
            latestVersion: currentOffer.version,
            notes: currentOffer.notes,
            receivedBytes: 0,
            totalBytes: currentOffer.asset.size,
            error: null,
          });
          if (cancelRequested) {
            cancelRequested = false;
            emit({
              phase: "available",
              receivedBytes: 0,
              totalBytes: currentOffer.asset.size,
              error: null,
            });
            return state;
          }
          const result = await native.download({
            url: currentOffer.asset.url,
            sha256: currentOffer.asset.sha256,
            name: currentOffer.asset.name,
            totalBytes: currentOffer.asset.size,
          });
          if (!result.ok) {
            if (result.code === "cancelled") {
              emit({
                phase: "available",
                receivedBytes: 0,
                totalBytes: currentOffer.asset.size,
                error: null,
              });
              return state;
            }
            const code = result.code === "checksum" ? "checksum" : "download";
            emit({
              phase: "error",
              receivedBytes: 0,
              error: { code, retry: "install", detail: result.detail },
            });
            return state;
          }
          if (cancelRequested) {
            cancelRequested = false;
            verified = null;
            emit({
              phase: "available",
              receivedBytes: 0,
              totalBytes: currentOffer.asset.size,
              error: null,
            });
            return state;
          }
          if (typeof result.path !== "string" || result.path === "") {
            emit({
              phase: "error",
              receivedBytes: 0,
              error: {
                code: "download",
                retry: "install",
                detail: "the download returned no file path",
              },
            });
            return state;
          }
          verified = { version: currentOffer.version, path: result.path };
          path = result.path;
        }

        if (await crawlActive()) {
          emit({
            phase: "error",
            receivedBytes: 0,
            error: { code: "crawl-running", retry: "install" },
          });
          return state;
        }
        if (cancelRequested) {
          cancelRequested = false;
          verified = null;
          emit({
            phase: "available",
            receivedBytes: 0,
            totalBytes: currentOffer.asset.size,
            error: null,
          });
          return state;
        }

        emit({
          phase: "installing",
          latestVersion: currentOffer.version,
          notes: currentOffer.notes,
          receivedBytes: state.totalBytes,
          totalBytes: currentOffer.asset.size,
          error: null,
        });
        const installed = await withInstallTimeout(
          native.install({ path }),
          deps.installTimeoutMs ?? INSTALL_TIMEOUT_MS,
        );
        if (installed.ok) {
          emit({
            phase: "available",
            receivedBytes: 0,
            totalBytes: currentOffer.asset.size,
            error: null,
          });
          return state;
        }
        if (installed.code === "permission") {
          emit({
            phase: "error",
            receivedBytes: 0,
            error: { code: "permission", retry: "install" },
          });
          return state;
        }
        if (installed.code === "missing") {
          verified = null;
          emit({
            phase: "error",
            receivedBytes: 0,
            error: { code: "install", retry: "install", detail: installed.detail },
          });
          return state;
        }
        emit({
          phase: "error",
          receivedBytes: 0,
          error: { code: "install", retry: "install", detail: installed.detail },
        });
        return state;
      } catch (error) {
        const code = state.phase === "downloading" ? "download" : "install";
        emit({
          phase: "error",
          receivedBytes: 0,
          error: { code, retry: "install", detail: describe(error) },
        });
        return state;
      }
    })();

    installPromise = run.finally(() => {
      installPromise = null;
    });
    return installPromise;
  }

  return {
    async getState() {
      return state;
    },
    check: () => check(),
    downloadAndInstall,
    async cancel() {
      if (state.phase === "downloading") {
        cancelRequested = true;
        void native.cancelDownload().catch(() => {});
      }
      return state;
    },
    async dismiss() {
      if (state.phase === "available" && !state.dismissed) emit({ dismissed: true });
      return state;
    },
    onState(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    startSilentCheck() {
      void check({ silent: true });
    },
    async close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      try {
        const handle = await progressHandle;
        await handle.remove();
      } catch {
        // The WebView may already be gone.
      }
    },
  };
}
