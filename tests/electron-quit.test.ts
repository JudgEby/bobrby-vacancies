import { describe, expect, it } from "vitest";

import { crawlRunning } from "../electron/quit";

function fakeFetch(body: unknown, status = 200): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(body), { status })) as typeof fetch;
}

describe("crawlRunning", () => {
  it("reports a crawl while a run holds the lock", async () => {
    expect(
      await crawlRunning("http://127.0.0.1:1", fakeFetch({ current: { id: 1 } })),
    ).toBe(true);
  });

  it("reports no crawl when the row says nothing is running", async () => {
    expect(await crawlRunning("http://127.0.0.1:1", fakeFetch({ current: null }))).toBe(
      false,
    );
  });

  it("fails open when the server does not answer", async () => {
    const broken = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;

    expect(await crawlRunning("http://127.0.0.1:1", broken)).toBe(false);
    expect(await crawlRunning("http://127.0.0.1:1", fakeFetch({}, 500))).toBe(false);
  });
});
