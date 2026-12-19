import { CapacitorHttp } from "@capacitor/core";

import type { HttpPort } from "../../core/ports/http";

/**
 * The native HTTP plugin surface the adapter uses. WebView `fetch` to bobr.by is
 * refused (no CORS headers on the site); CapacitorHttp goes through Android's
 * own HTTP stack with our user agent and hard timeouts.
 */
export interface NativeHttpPlugin {
  get(options: {
    url: string;
    headers?: Record<string, string>;
    connectTimeout?: number;
    readTimeout?: number;
  }): Promise<{ status: number; data: unknown }>;
}

/** Same browser user agent the desktop crawl sends. */
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

export function createCapacitorHttp(http: NativeHttpPlugin = CapacitorHttp): HttpPort {
  return {
    async getText(url: string, options: { timeoutMs: number }): Promise<string> {
      const response = await http.get({
        url,
        headers: { "user-agent": USER_AGENT },
        connectTimeout: options.timeoutMs,
        readTimeout: options.timeoutMs,
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      if (typeof response.data !== "string") {
        throw new Error(`non-text answer for ${url}`);
      }
      return response.data;
    },
  };
}
