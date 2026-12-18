"use client";

import type { AnchorHTMLAttributes } from "react";

import { useRuntime } from "./runtime";

type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string };

/** Internal paths go through the runtime's href adapter; external URLs stay as written. */
function isInternal(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

export function AppLink({ href, ...rest }: AppLinkProps) {
  const runtime = useRuntime();
  return <a href={isInternal(href) ? runtime.href(href) : href} {...rest} />;
}
