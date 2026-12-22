import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";

import type { AppDataClient, ListScreenParams } from "@/app/_data/app-data";
import { httpAppDataClient } from "@/app/_data/http-client";
import { AppRuntimeProvider, type AppRuntime } from "@/app/_ui/runtime";
import type { AndroidActions } from "@/lib/android-actions";
import type { DeviceSyncGuestBridge } from "@/lib/device-sync-types";

export function isInternalPath(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

/** The SPA's internal links live in the hash fragment; everything else is untouched. */
export function hashHref(href: string): string {
  return isInternalPath(href) ? `#${href}` : href;
}

/** The query string carried in a hash address, or "" when there is none. */
export function hashSearch(hash: string): string {
  const at = hash.indexOf("?");
  return at === -1 ? "" : hash.slice(at + 1);
}

/** The list route's query string as the raw screen parameters the client sends. */
export function parseListParams(params: URLSearchParams): ListScreenParams {
  return {
    tab: params.get("tab"),
    shown: params.get("shown"),
    q: params.get("q"),
    tags: params.get("tags"),
    tagsMode: params.get("tagsMode"),
  };
}

/**
 * The static app's runtime: hash navigation through React Router, and a
 * `refresh()` that bumps a version so the mounted screen and the sidebar
 * re-read their models in place without a page reload.
 */
/**
 * Wires the platform's "app came back to the front" notifications to the
 * runtime's refresh. A plain browser has no such subscription and does nothing.
 */
export function connectResume(
  subscribeResume: ((handler: () => void) => () => void) | undefined,
  refresh: () => void,
): () => void {
  if (subscribeResume === undefined) return () => {};
  return subscribeResume(() => refresh());
}

export function ViteRuntimeProvider({
  children,
  client = httpAppDataClient,
  deviceSyncRole,
  guestSyncBridge,
  actions,
}: {
  children: ReactNode;
  client?: AppDataClient;
  deviceSyncRole?: "host" | "guest";
  guestSyncBridge?: DeviceSyncGuestBridge | null;
  actions?: AndroidActions;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  const value = useMemo<AppRuntime>(
    () => ({
      client,
      refresh,
      version,
      pathname: location.pathname,
      searchParams: new URLSearchParams(location.search),
      navigate: (href, options) => {
        void navigate(href, { replace: options?.replace === true });
      },
      href: hashHref,
      clientNavigation: true,
      ...(deviceSyncRole === undefined ? {} : { deviceSyncRole }),
      ...(guestSyncBridge === undefined ? {} : { guestSyncBridge }),
      ...(actions === undefined ? {} : { actions }),
    }),
    [
      client,
      location.pathname,
      location.search,
      refresh,
      version,
      navigate,
      deviceSyncRole,
      guestSyncBridge,
      actions,
    ],
  );

  return <AppRuntimeProvider value={value}>{children}</AppRuntimeProvider>;
}
