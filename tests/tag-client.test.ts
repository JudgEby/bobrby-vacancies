import { describe, expect, it } from "vitest";

import { TagRequestError, createTagClient } from "../lib/tag-client";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** A fetch that records every call and answers the same JSON every time. */
function recorder(answer: unknown, status = 200): { impl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(answer), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { impl, calls };
}

const tag = { id: 3, name: "Доставка", color: "green", count: 2 };

describe("the tag client", () => {
  it("reads the dictionary once and keeps it for the next menu", async () => {
    const { impl, calls } = recorder({ tags: [tag] });
    const client = createTagClient(impl);

    expect(await client.list()).toEqual([tag]);
    expect(await client.list()).toEqual([tag]);
    expect(calls.filter((call) => call.url === "/api/tags" && call.init?.method === undefined)).toHaveLength(
      1,
    );
  });

  it("forgets the dictionary after a write", async () => {
    const { impl, calls } = recorder({ tag });
    const client = createTagClient(impl);

    await client.list();
    await client.update(3, "Доставка", "rose");
    await client.list();
    expect(calls.filter((call) => call.url === "/api/tags" && call.init?.method === undefined)).toHaveLength(
      2,
    );
  });

  it("sends the attach and detach bodies to /api/state", async () => {
    const { impl, calls } = recorder({ ok: true });
    const client = createTagClient(impl);

    await client.attach(5, 3);
    await client.detach(5, 3);

    expect(calls.map((call) => call.url)).toEqual(["/api/state", "/api/state"]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      action: "tag-add",
      id: 5,
      tagId: 3,
    });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      action: "tag-remove",
      id: 5,
      tagId: 3,
    });
  });

  it("creates a tag, with a vacancy when the card asked for one", async () => {
    const { impl, calls } = recorder({ tag }, 201);
    const client = createTagClient(impl);

    expect(await client.create("Доставка", "green", 5)).toEqual(tag);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      action: "create",
      name: "Доставка",
      color: "green",
      vacancyId: 5,
    });
  });

  it("throws with the server's status so the island can word it", async () => {
    const { impl } = recorder({ error: "tag name already taken" }, 409);
    const client = createTagClient(impl);

    await expect(client.create("Доставка", "green")).rejects.toBeInstanceOf(TagRequestError);
    await expect(client.create("Доставка", "green")).rejects.toMatchObject({ status: 409 });
  });
});
