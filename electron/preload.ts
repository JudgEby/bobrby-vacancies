import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import type { BobrbyUpdaterBridge, UpdateState } from "../lib/update-types";

/**
 * The only bridge between the renderer and Electron's main process.
 *
 * The window stays sandboxed with context isolation on; the page sees just
 * these six methods under `window.bobrbyUpdater` and never `ipcRenderer`
 * itself. State arrives from the main process over one channel; the returned
 * function removes the listener.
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

contextBridge.exposeInMainWorld("bobrbyUpdater", api);
