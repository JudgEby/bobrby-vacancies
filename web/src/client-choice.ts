import { createDesktopAppDataClient } from "@/app/_data/desktop-client";
import type { AppDataClient } from "@/app/_data/app-data";
import type { AndroidActions } from "@/lib/android-actions";
import type { DeviceSyncGuestBridge } from "@/lib/device-sync-types";
import type { BobrbyAppBridge } from "@/lib/desktop-bridge";

/** What the app needs from its platform at boot: the data client and resume notifications. */
export interface NativeRuntime {
  client: AppDataClient;
  subscribeResume(handler: () => void): () => void;
  deviceSyncRole?: "host" | "guest";
  guestSyncBridge?: DeviceSyncGuestBridge | null;
  /** Android's dialer and share sheet; other runtimes leave it out. */
  actions?: AndroidActions;
}

/**
 * Picks the runtime: on Capacitor the Android boot (database, migrations,
 * reconciliation) runs; with Electron's preload bridge the desktop IPC client
 * is used; in a plain browser the HTTP client keeps working. A failed native
 * boot rejects — the app shows the error rather than silently trying to reach
 * a server that is not there.
 */
export function desktopRuntime(bridge: BobrbyAppBridge): NativeRuntime {
  return {
    client: createDesktopAppDataClient(bridge),
    subscribeResume: () => () => {},
    deviceSyncRole: "host",
  };
}

export async function chooseRuntime(
  isNative: boolean,
  bootNative: () => Promise<NativeRuntime>,
  http: NativeRuntime,
  desktop?: BobrbyAppBridge,
): Promise<NativeRuntime> {
  if (isNative) return bootNative();
  if (desktop !== undefined) return desktopRuntime(desktop);
  return http;
}
