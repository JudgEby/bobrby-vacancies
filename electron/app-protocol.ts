import { resolve, sep } from "node:path";

/**
 * The custom scheme that serves the static UI build to the packaged Electron
 * window. A plain `file://` URL blocks ES module scripts, and a loopback HTTP
 * server would need a free port; an `app://` scheme registered as standard and
 * secure behaves like an origin with relative asset paths and hash routes.
 */
export const APP_SCHEME = "app";
export const APP_HOST = "bobrby";
export const APP_INDEX_URL = "app://bobrby/index.html";

/** Whether a navigation target belongs to the app's own scheme and host. */
export function isAppUrl(target: string): boolean {
  try {
    const url = new URL(target);
    return url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST;
  } catch {
    return false;
  }
}

/**
 * Maps one `app://bobrby/...` request to a file under `webRoot`. Returns null
 * for a foreign origin, a malformed escape or any path outside the folder; the
 * protocol handler turns null into a 404.
 */
export function resolveAppAsset(requestUrl: string, webRoot: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return null;

  // The URL parser folds literal `..` segments before we see the pathname, so
  // check the raw path too: an explicit traversal attempt is refused outright
  // instead of silently becoming a path inside the web folder.
  const rawPath = requestUrl.split(/[?#]/, 1)[0] ?? "";
  let rawDecoded: string;
  try {
    rawDecoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (rawDecoded.includes("\0") || rawDecoded.includes("\\")) return null;
  if (rawDecoded.split("/").some((segment) => segment === "..")) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;

  const relative = decoded.replace(/^\/+/, "") || "index.html";
  const root = resolve(webRoot);
  const target = resolve(root, relative);
  if (target === root || !target.startsWith(root + sep)) return null;
  return target;
}
