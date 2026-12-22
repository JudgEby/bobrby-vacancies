import type { DesktopMethod } from "@/lib/desktop-bridge";
import type { DeviceSyncState } from "@/lib/device-sync-types";

/**
 * What the sync screen needs from whichever platform runs it: the desktop
 * answers through the preload IPC bridge, the phone re-exports its own
 * implementation over Capacitor; a plain browser in a dev server has none.
 */
export interface DeviceSyncUiBridge {
  state(): Promise<DeviceSyncState>;
  open(): Promise<DeviceSyncState>;
  close(): Promise<DeviceSyncState>;
  forget(id: string): Promise<DeviceSyncState>;
  answerReplace(accept: boolean): Promise<DeviceSyncState>;
  newCode(): Promise<DeviceSyncState>;
  acknowledge(): Promise<DeviceSyncState>;
  leave(): Promise<DeviceSyncState>;
}

export function desktopDeviceSyncBridge(): DeviceSyncUiBridge | null {
  if (typeof window === "undefined") return null;
  const app = window.bobrbyApp;
  if (app === undefined) return null;
  const call = async <T,>(method: DesktopMethod, payload?: unknown): Promise<T> => {
    const reply = await app.invoke(method, payload);
    if (!reply.ok) throw new Error(reply.error);
    return reply.value as T;
  };
  return {
    state: () => call<DeviceSyncState>("deviceSync.state"),
    open: () => call<DeviceSyncState>("deviceSync.open"),
    close: () => call<DeviceSyncState>("deviceSync.close"),
    forget: (id) => call<DeviceSyncState>("deviceSync.forget", { id }),
    answerReplace: (accept) => call<DeviceSyncState>("deviceSync.answerReplace", { accept }),
    newCode: () => call<DeviceSyncState>("deviceSync.newCode"),
    acknowledge: () => call<DeviceSyncState>("deviceSync.acknowledge"),
    leave: () => call<DeviceSyncState>("deviceSync.leave"),
  };
}
