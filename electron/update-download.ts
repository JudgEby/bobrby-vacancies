import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import type { UpdateErrorCode } from "../lib/update-types";

/** A download or installation step failed with a code the dialog can explain. */
export class UpdateStepError extends Error {
  constructor(
    public readonly code: UpdateErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "UpdateStepError";
  }
}

/** The user cancelled the download; the partial file has already been removed. */
export class UpdateCancelledError extends Error {
  constructor() {
    super("update download cancelled");
    this.name = "UpdateCancelledError";
  }
}

export interface DownloadOptions {
  url: string;
  destination: string;
  /** Expected lowercase hex SHA-256 of the whole file (from the GitHub release digest). */
  sha256: string;
  /** Size stated by the release, used for progress when the server omits Content-Length. */
  expectedBytes?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (received: number, total: number) => void;
  /** How long the server may take to answer with headers before the attempt fails. */
  headersTimeoutMs?: number;
  /** How long the body may go without sending a byte before the attempt fails. */
  idleTimeoutMs?: number;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Downloads one release asset to `destination`, hashing the bytes as they
 * arrive. The file only survives when the SHA-256 matches; every failure path
 * removes the partial file. A caller abort rejects with `UpdateCancelledError`.
 */
export async function downloadUpdateAsset(options: DownloadOptions): Promise<{ bytes: number }> {
  if (options.signal?.aborted) throw new UpdateCancelledError();
  const fetchImpl = options.fetchImpl ?? fetch;
  mkdirSync(dirname(options.destination), { recursive: true });

  // The fetch's own abort controller follows the caller's signal and a bounded
  // wait for headers, so neither a silent server nor Cancel can hang the read.
  const controller = new AbortController();
  const abortByCaller = (): void => controller.abort();
  options.signal?.addEventListener("abort", abortByCaller, { once: true });
  let headersTimedOut = false;
  const timer = setTimeout(
    () => {
      headersTimedOut = true;
      controller.abort();
    },
    options.headersTimeoutMs ?? 30_000,
  );

  let response: Response;
  try {
    response = await fetchImpl(options.url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        Accept: "application/octet-stream",
        "User-Agent": "BobrbyVacancies-Updater",
      },
    });
  } catch (error) {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abortByCaller);
    if (options.signal?.aborted) throw new UpdateCancelledError();
    if (headersTimedOut) {
      throw new UpdateStepError("download", "the update server did not answer in time", {
        cause: error,
      });
    }
    throw new UpdateStepError("download", describe(error), { cause: error });
  }
  clearTimeout(timer);

  let idleTimedOut = false;
  let idleTimer: NodeJS.Timeout | null = null;
  const clearIdle = (): void => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const armIdle = (): void => {
    clearIdle();
    idleTimer = setTimeout(() => {
      idleTimedOut = true;
      controller.abort();
    }, options.idleTimeoutMs ?? 60_000);
  };

  try {
    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // The status is the failure worth reporting; closing the body is best-effort.
      }
      throw new UpdateStepError("download", `the update server answered HTTP ${response.status}`);
    }
    if (response.body === null) {
      throw new UpdateStepError("download", "the update answer has no body");
    }

    const headerLength = Number(response.headers.get("content-length"));
    const total =
      options.expectedBytes !== undefined && options.expectedBytes > 0
        ? options.expectedBytes
        : Number.isFinite(headerLength) && headerLength > 0
          ? headerLength
          : 0;

    const hash = createHash("sha256");
    let received = 0;
    let fd: number | null = openSync(options.destination, "w");
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      reader = response.body.getReader();
      armIdle();
      for (;;) {
        if (options.signal?.aborted) throw new UpdateCancelledError();
        const { done, value } = await reader.read();
        if (done) break;
        if (options.signal?.aborted) throw new UpdateCancelledError();
        if (value === undefined || value.byteLength === 0) continue;
        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        let offset = 0;
        while (offset < chunk.length) {
          offset += writeSync(fd, chunk, offset, chunk.length - offset);
        }
        hash.update(chunk);
        received += chunk.byteLength;
        armIdle();
        options.onProgress?.(received, total);
      }
      clearIdle();
      closeSync(fd);
      fd = null;
    } catch (error) {
      clearIdle();
      if (reader !== null) {
        try {
          await reader.cancel();
        } catch {
          // The stream may already be errored from the abort.
        }
      }
      rmSync(options.destination, { force: true });
      if (error instanceof UpdateCancelledError || options.signal?.aborted) {
        throw new UpdateCancelledError();
      }
      if (idleTimedOut) {
        throw new UpdateStepError("download", "the download stopped sending data", {
          cause: error,
        });
      }
      if (error instanceof UpdateStepError) throw error;
      throw new UpdateStepError("download", describe(error), { cause: error });
    } finally {
      clearIdle();
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Already closed or invalid; the partial file is removed below.
        }
      }
    }

    const digest = hash.digest("hex");
    if (digest !== options.sha256.toLowerCase()) {
      rmSync(options.destination, { force: true });
      throw new UpdateStepError(
        "checksum",
        `the downloaded file's SHA-256 differs (expected ${options.sha256.toLowerCase()}, got ${digest})`,
      );
    }
    return { bytes: received };
  } finally {
    clearIdle();
    options.signal?.removeEventListener("abort", abortByCaller);
  }
}
