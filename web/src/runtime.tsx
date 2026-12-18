import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";

import type { ListScreenParams } from "@/app/_data/app-data";
import { httpAppDataClient } from "@/app/_data/http-client";
import { AppRuntimeProvider, type AppRuntime } from "@/app/_ui/runtime";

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
export function ViteRuntimeProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  const value = useMemo<AppRuntime>(
    () => ({
      client: httpAppDataClient,
      refresh,
      version,
      pathname: location.pathname,
      searchParams: new URLSearchParams(location.search),
      navigate: (href, options) => {
        void navigate(href, { replace: options?.replace === true });
      },
      href: hashHref,
      clientNavigation: true,
    }),
    [location.pathname, location.search, refresh, version, navigate],
  );

  return <AppRuntimeProvider value={value}>{children}</AppRuntimeProvider>;
}
