"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, type ReactNode } from "react";

import { httpAppDataClient } from "@/app/_data/http-client";
import { AppRuntimeProvider, type AppRuntime } from "@/app/_ui/runtime";

/**
 * The Next runtime for the shared screens: plain paths, the Next router for
 * navigation and refreshes, and the HTTP data client. During the migration the
 * Next app still renders the same screens; Phase 15 replaces this shell on
 * desktop with the static build behind IPC.
 */
export function NextRuntimeProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const query = params.toString();

  const value = useMemo<AppRuntime>(
    () => ({
      client: httpAppDataClient,
      refresh: () => router.refresh(),
      version: 0,
      pathname: pathname ?? "/",
      searchParams: new URLSearchParams(query),
      navigate: (href, options) => {
        if (options?.replace) router.replace(href);
        else router.push(href);
      },
      href: (path) => path,
      clientNavigation: false,
    }),
    [router, pathname, query],
  );

  return <AppRuntimeProvider value={value}>{children}</AppRuntimeProvider>;
}
