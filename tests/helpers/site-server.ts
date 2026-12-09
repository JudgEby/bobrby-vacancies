import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

/** One request the server answered, by the page number asked for. */
export interface SiteRequest {
  page: number;
}

export interface SiteServerOptions {
  /** The counter printed on page 1, when the real `939` is not wanted. */
  totalCount?: number;
  /** Page number → how many 500 answers before it succeeds; `Infinity` never. */
  failures?: Record<number, number>;
  /** Page number → raw HTML served instead of the fixture. */
  overrides?: Record<number, string>;
  /** Page number → accept the request and never answer it. */
  hangs?: Record<number, boolean>;
}

export interface SiteServer {
  /** Page 1 of the section: `http://127.0.0.1:<port>/job/vacancy/`. */
  url: string;
  /** Every request served, in arrival order. */
  requests: SiteRequest[];
  close: () => Promise<void>;
}

const PAGE_1 = readFileSync(
  fileURLToPath(new URL("../fixtures/page-1.html", import.meta.url)),
  "utf8",
);

// Pages 2..19 of the live site look like page 2; the same file is served for
// every one of them, with the vacancy numbers prefixed by the page number so
// the copies hold distinct vacancies, the way the real site does.
const PAGE_N = readFileSync(
  fileURLToPath(new URL("../fixtures/page-2.html", import.meta.url)),
  "utf8",
);

function bodyOf(page: number, options: SiteServerOptions): string {
  const override = options.overrides?.[page];
  if (override !== undefined) return override;

  if (page === 1) {
    const html =
      options.totalCount === undefined
        ? PAGE_1
        : PAGE_1.replace(/(page_listing_counter">)\d+/, `$1${options.totalCount}`);
    return html;
  }

  return PAGE_N.replace(
    /rec_id="15_(\d+)"/g,
    (_match, id: string) => `rec_id="15_${page}${id}"`,
  );
}

/**
 * A stand-in for the live section: serves the frozen fixtures over HTTP so the
 * crawl runs against real sockets without touching bobr.by. Every request is
 * recorded, and a page can be made to fail a set number of times.
 */
export async function startSiteServer(options: SiteServerOptions = {}): Promise<SiteServer> {
  const requests: SiteRequest[] = [];
  const remainingFailures: Record<number, number> = { ...options.failures };

  const httpServer = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
    requests.push({ page });

    // A page that holds the socket open forever: the crawler must time out.
    if (options.hangs?.[page]) return;

    const left = remainingFailures[page] ?? 0;
    if (left > 0) {
      remainingFailures[page] = left - 1;
      response.writeHead(500, { "content-type": "text/html; charset=utf-8" });
      response.end("<html><body>server error</body></html>");
      return;
    }

    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(bodyOf(page, options));
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = httpServer.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/job/vacancy/`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.closeAllConnections();
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
