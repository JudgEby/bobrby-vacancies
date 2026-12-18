"use client";

import type { AnchorHTMLAttributes } from "react";

import { useRuntime } from "./runtime";

type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string };

/** Internal paths go through the runtime's href adapter; external URLs stay as written. */
function isInternal(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

export function AppLink(props: AppLinkProps) {
  const runtime = useRuntime();
  const href = isInternal(props.href) ? runtime.href(props.href) : props.href;
  // Replacing the key in place keeps the attribute order the caller wrote.
  return <a {...{ ...props, href }} />;
}
