import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  UpdateCancelledError,
  UpdateStepError,
  downloadUpdateAsset,
} from "../electron/update-download";

let dir: string;
let destination: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-dl-"));
  destination = join(dir, "download.bin");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function streamOf(chunks: Buffer[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    },
  });
}

describe("downloadUpdateAsset", () => {
  it("writes the body, hashes it on the fly and reports progress", async () => {
    const first = Buffer.from("hello ");
    const second = Buffer.from("world");
    const body = Buffer.concat([first, second]);
    const progress: [number, number][] = [];
    const calls: string[] = [];

    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(String(url));
      expect(init?.signal).toBeDefined();
      return new Response(streamOf([first, second]), {
        status: 200,
        headers: { "content-length": String(body.length) },
      });
    }) as typeof fetch;

    const result = await downloadUpdateAsset({
      url: "https://example.test/update.exe",
      destination,
      sha256: sha256(body),
      expectedBytes: body.length,
      fetchImpl: fakeFetch,
      onProgress: (received, total) => progress.push([received, total]),
    });

    expect(result).toEqual({ bytes: body.length });
    expect(calls).toEqual(["https://example.test/update.exe"]);
    expect(readFileSync(destination)).toEqual(body);
    expect(progress[0]).toEqual([first.length, body.length]);
    expect(progress[progress.length - 1]).toEqual([body.length, body.length]);
  });

  it("removes the file and fails with checksum when the hash differs", async () => {
    const body = Buffer.from("tampered");
    const fakeFetch = (async () =>
      new Response(streamOf([body]), { status: 200 })) as unknown as typeof fetch;

    const error = await downloadUpdateAsset({
      url: "https://example.test/update.exe",
      destination,
      sha256: "0".repeat(64),
      fetchImpl: fakeFetch,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UpdateStepError);
    expect((error as UpdateStepError).code).toBe("checksum");
    expect(existsSync(destination)).toBe(false);
  });

  it("fails with download on a non-200 answer", async () => {
    const fakeFetch = (async () => new Response("missing", { status: 404 })) as unknown as typeof fetch;
    const error = await downloadUpdateAsset({
      url: "https://example.test/update.exe",
      destination,
      sha256: "0".repeat(64),
      fetchImpl: fakeFetch,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UpdateStepError);
    expect((error as UpdateStepError).code).toBe("download");
    expect((error as Error).message).toMatch(/404/);
  });

  it("fails with download when fetch rejects", async () => {
    const fakeFetch = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const error = await downloadUpdateAsset({
      url: "https://example.test/update.exe",
      destination,
      sha256: "0".repeat(64),
      fetchImpl: fakeFetch,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UpdateStepError);
    expect((error as UpdateStepError).code).toBe("download");
  });

  it("fails with download when the body stops sending data and removes the partial file", async () => {
    const first = Buffer.from("first part");
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(first));
          init?.signal?.addEventListener("abort", () => {
            try {
              controller.error(Object.assign(new Error("aborted"), { name: "AbortError" }));
            } catch {
              // The stream may already be closed.
            }
          });
        },
      });
      return new Response(stream, { status: 200 });
    }) as typeof fetch;

    const error = await downloadUpdateAsset({
      url: "https://example.test/update.exe",
      destination,
      sha256: sha256(first),
      fetchImpl: fakeFetch,
      idleTimeoutMs: 40,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UpdateStepError);
    expect((error as UpdateStepError).code).toBe("download");
    expect((error as Error).message).toMatch(/stopped sending|timed out/i);
    expect(existsSync(destination)).toBe(false);
  });

  it("stops when the caller aborts mid-download and removes the partial file", async () => {
    const controller = new AbortController();
    const first = Buffer.from("part one");
    const second = Buffer.from("part two");
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        pulls += 1;
        if (pulls === 1) stream.enqueue(new Uint8Array(first));
        else if (pulls === 2) stream.enqueue(new Uint8Array(second));
        else stream.close();
      },
    });
    const fakeFetch = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;

    const error = await downloadUpdateAsset({
      url: "https://example.test/update.exe",
      destination,
      sha256: sha256(Buffer.concat([first, second])),
      fetchImpl: fakeFetch,
      signal: controller.signal,
      onProgress: () => controller.abort(),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UpdateCancelledError);
    expect(existsSync(destination)).toBe(false);
  });
});
