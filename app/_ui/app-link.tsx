"use client";

import type { AnchorHTMLAttributes, MouseEvent } from "react";

import { useRuntime } from "./runtime";

type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string };

/** Internal paths go through the runtime's href adapter; external URLs stay as written. */
function isInternal(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

export interface LinkClickInfo {
  clientNavigation: boolean;
  href: string;
  target?: string;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/**
 * A plain left click on an internal link in the SPA is handled by the router
 * (push navigation, scroll reset, back/forward); modified clicks, new tabs and
 * external URLs keep the browser's own behaviour.
 */
export function shouldHandleClientClick(info: LinkClickInfo): boolean {
  if (!info.clientNavigation || info.defaultPrevented) return false;
  if (!isInternal(info.href)) return false;
  if (info.target !== undefined && info.target !== "" && info.target !== "_self") return false;
  if (info.button !== 0 || info.metaKey || info.ctrlKey || info.shiftKey || info.altKey) {
    return false;
  }
  return true;
}

export function AppLink(props: AppLinkProps) {
  const runtime = useRuntime();
  const href = isInternal(props.href) ? runtime.href(props.href) : props.href;

  function onClick(event: MouseEvent<HTMLAnchorElement>): void {
    props.onClick?.(event);
    if (
      !shouldHandleClientClick({
        clientNavigation: runtime.clientNavigation,
        href: props.href,
        target: props.target,
        button: event.button,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        defaultPrevented: event.defaultPrevented,
      })
    ) {
      return;
    }
    event.preventDefault();
    runtime.navigate(props.href);
  }

  // Replacing the key in place keeps the attribute order the caller wrote.
  return <a {...{ ...props, href, onClick }} />;
}
