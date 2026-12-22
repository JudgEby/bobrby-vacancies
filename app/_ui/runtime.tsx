import type { ReactNode } from "react";
import { createContext, useContext } from "react";

import type { AppDataClient } from "@/app/_data/app-data";
import { httpAppDataClient } from "@/app/_data/http-client";
import type { AndroidActions } from "@/lib/android-actions";
import type { DeviceSyncGuestBridge } from "@/lib/device-sync-types";

/**
 * What a screen needs from its shell: the data client, a way to reload the
 * current screen, and the navigation of the platform it runs on. In Next the
 * runtime delegates to the Next router and keeps plain addresses; in the static
 * Vite build it wraps React Router hash routes; tests get the defaults below.
 */
export interface AppRuntime {
  client: AppDataClient;
  refresh(): void;
  /** Bumped by a browser refresh so route loaders re-read their model. */
  version: number;
  pathname: string;
  searchParams: URLSearchParams;
  navigate(href: string, options?: { replace?: boolean }): void;
  /** Transforms an internal path for an anchor; external URLs pass through. */
  href(path: string): string;
  /** Whether internal link clicks are routed by `navigate` instead of the browser. */
  clientNavigation: boolean;
  /** Which side of the device sync this runtime is: the desktop host or the phone guest. */
  deviceSyncRole?: "host" | "guest";
  /** The phone's sync bridge; the desktop resolves its own through the preload window. */
  guestSyncBridge?: DeviceSyncGuestBridge | null;
  /** Android's dialer and share sheet; absent on desktop and in the plain browser. */
  actions?: AndroidActions;
}

export const defaultRuntime: AppRuntime = {
  client: httpAppDataClient,
  refresh: () => {},
  version: 0,
  pathname: "/",
  searchParams: new URLSearchParams(),
  navigate: () => {},
  href: (path) => path,
  clientNavigation: false,
};

const RuntimeContext = createContext<AppRuntime>(defaultRuntime);

export function AppRuntimeProvider({
  value,
  children,
}: {
  value: AppRuntime;
  children: ReactNode;
}) {
  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): AppRuntime {
  return useContext(RuntimeContext);
}
