import type { HttpPort } from "../../core/ports/http";

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

/** The desktop fetcher: one page, a browser user agent, a hard timeout. */
export function createNodeHttp(): HttpPort {
  return {
    async getText(url: string, options: { timeoutMs: number }): Promise<string> {
      const response = await fetch(url, {
        headers: { "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return response.text();
    },
  };
}
