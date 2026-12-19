/**
 * The shape of the in-app update state, shared by the Electron main process
 * (which owns it), the preload bridge, and the renderer that displays it.
 *
 * This module has no Node or Electron imports: the browser bundle includes the
 * types and the dialog's vocabulary without pulling in the updater.
 */
export type UpdateFlavor = "installed" | "portable" | "android";

export type UpdatePhase =
  | "idle"
  | "checking"
  | "upToDate"
  | "available"
  | "downloading"
  | "preparing"
  | "installing"
  | "error";

export type UpdateErrorCode =
  | "network"
  | "no-asset"
  | "checksum"
  | "download"
  | "extract"
  | "launch"
  | "permission"
  | "install"
  | "crawl-running"
  | "unknown";

/** Which action the error's retry button repeats. */
export type UpdateRetry = "check" | "install";

export interface UpdateError {
  code: UpdateErrorCode;
  retry: UpdateRetry;
  /** Technical text for the log and diagnostics; never the only explanation shown. */
  detail?: string;
}

export interface UpdateState {
  phase: UpdatePhase;
  /** The running program's version (from package.json). */
  currentVersion: string;
  /** The newer version found on GitHub, or null until one is known. */
  latestVersion: string | null;
  /** Release notes as plain text; empty when the release has none. */
  notes: string;
  /** Bytes received so far while downloading. */
  receivedBytes: number;
  /** Expected download size, or 0 when the release did not state a usable one. */
  totalBytes: number;
  error: UpdateError | null;
  /** The user closed the automatic offer for this version in this run. */
  dismissed: boolean;
}

/** The API the preload script exposes as `window.bobrbyUpdater`. */
export interface BobrbyUpdaterBridge {
  getState(): Promise<UpdateState>;
  check(): Promise<UpdateState>;
  downloadAndInstall(): Promise<UpdateState>;
  cancel(): Promise<UpdateState>;
  dismiss(): Promise<UpdateState>;
  /** Subscribes to state changes; returns an unsubscribe function. */
  onState(listener: (state: UpdateState) => void): () => void;
}

export function initialUpdateState(currentVersion: string): UpdateState {
  return {
    phase: "idle",
    currentVersion,
    latestVersion: null,
    notes: "",
    receivedBytes: 0,
    totalBytes: 0,
    error: null,
    dismissed: false,
  };
}
