import { afterEach, describe, expect, it } from "vitest";

import { parseListingPage } from "../lib/parser";
import { startSiteServer, type SiteServer } from "./helpers/site-server";

const NOW = new Date("2026-12-09T12:00:00.000Z");

let server: SiteServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

describe("startSiteServer", () => {
  it("serves page 1 and distinct cards on every later page", async () => {
    server = await startSiteServer();

    const first = parseListingPage(await (await fetch(server.url)).text(), server.url, NOW);
    const second = parseListingPage(
      await (await fetch(`${server.url}?page=2`)).text(),
      server.url,
      NOW,
    );
    const third = parseListingPage(
      await (await fetch(`${server.url}?page=3`)).text(),
      server.url,
      NOW,
    );

    expect(first.cards).toHaveLength(49);
    expect(first.totalCount).toBe(939);
    expect(first.lastPage).toBe(19);
    expect(second.cards).toHaveLength(50);
    const ids = [first, second, third].flatMap((page) => page.cards.map((card) => card.externalId));
    expect(new Set(ids).size).toBe(149);
  });

  it("fails a page the requested number of times, then serves it", async () => {
    server = await startSiteServer({ failures: { 3: 2 } });

    expect((await fetch(`${server.url}?page=3`)).status).toBe(500);
    expect((await fetch(`${server.url}?page=3`)).status).toBe(500);
    expect((await fetch(`${server.url}?page=3`)).status).toBe(200);
    expect(server.requests.filter((request) => request.page === 3)).toHaveLength(3);
  });

  it("replaces a page body and the counter when asked", async () => {
    server = await startSiteServer({
      overrides: { 2: "<html><body>captcha</body></html>" },
      totalCount: 5000,
    });

    expect(await (await fetch(`${server.url}?page=2`)).text()).toContain("captcha");
    expect(await (await fetch(server.url)).text()).toContain("5000");
  });
});
