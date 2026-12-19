import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import type { BobrbyAppBridge, DesktopReply } from "../lib/desktop-bridge";
import type { BobrbyUpdaterBridge, UpdateState } from "../lib/update-types";

/**
 * The only bridges between the renderer and Electron's main process.
 *
 * The window stays sandboxed with context isolation on; the page sees the six
 * updater methods under `window.bobrbyUpdater` and the single `invoke` call
 * under `window.bobrbyApp`, and never `ipcRenderer` itself. State arrives from
 * the main process over one channel; the returned function removes the
 * listener.
 */
const api: BobrbyUpdaterBridge = {
  getState: () => ipcRenderer.invoke("updater:get-state") as Promise<UpdateState>,
  check: () => ipcRenderer.invoke("updater:check") as Promise<UpdateState>,
  downloadAndInstall: () =>
    ipcRenderer.invoke("updater:install") as Promise<UpdateState>,
  cancel: () => ipcRenderer.invoke("updater:cancel") as Promise<UpdateState>,
  dismiss: () => ipcRenderer.invoke("updater:dismiss") as Promise<UpdateState>,
  onState(listener) {
    const handler = (_event: IpcRendererEvent, state: UpdateState): void => {
      listener(state);
    };
    ipcRenderer.on("updater:state", handler);
    return () => {
      ipcRenderer.removeListener("updater:state", handler);
    };
  },
};

const app: BobrbyAppBridge = {
  invoke: (method, payload) =>
    ipcRenderer.invoke("app:invoke", method, payload) as Promise<DesktopReply>,
};

contextBridge.exposeInMainWorld("bobrbyUpdater", api);
contextBridge.exposeInMainWorld("bobrbyApp", app);
