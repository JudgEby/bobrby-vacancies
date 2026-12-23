/**
 * The request/reply contract of the desktop preload bridge (`window.bobrbyApp`).
 *
 * No Node or Electron imports: the preload script, the Electron main process
 * and the renderer bundle all share these types. Every call answers with an
 * envelope so a failed request keeps its HTTP-like status instead of losing it
 * when it crosses IPC.
 */
export type DesktopMethod =
  | "sidebar"
  | "listPage"
  | "detailPage"
  | "listWindow"
  | "syncStatus"
  | "startSync"
  | "setAutoSync"
  | "setTextScale"
  | "setTheme"
  | "applyState"
  | "undo"
  | "tags.list"
  | "tags.create"
  | "tags.update"
  | "tags.remove"
  | "tags.attach"
  | "tags.detach"
  | "deviceSync.state"
  | "deviceSync.open"
  | "deviceSync.close"
  | "deviceSync.forget"
  | "deviceSync.answerReplace"
  | "deviceSync.newCode"
  | "deviceSync.acknowledge"
  | "deviceSync.leave";

export type DesktopReply =
  | { ok: true; value: unknown }
  | { ok: false; status: number; error: string };

/** The API the preload script exposes as `window.bobrbyApp`. */
export interface BobrbyAppBridge {
  invoke(method: DesktopMethod, payload?: unknown): Promise<DesktopReply>;
}

declare global {
  interface Window {
    /**
     * Exposed by `electron/preload.ts` in the packaged desktop app only.
     * Absent in a plain browser, on Android and in `npm run dev`.
     */
    bobrbyApp?: BobrbyAppBridge;
  }
}
