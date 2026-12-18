import type Database from "better-sqlite3";

import { createNodeHash } from "../adapters/desktop/hash";
import { createNodeHttp } from "../adapters/desktop/http";
import { createEngine, OCR_ENGINE } from "../adapters/desktop/ocr-engine";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { HttpPort } from "../core/ports/http";
import type { OcrEngine } from "../core/ports/ocr";
import {
  runSync as runCoreSync,
  type RunSyncDeps,
  type SyncResult,
} from "../core/use-cases/sync";

export {
  DEFAULT_BASE_URL,
  MIN_COVERAGE_RATIO,
  PAGE_DELAY_MS,
  REQUEST_TIMEOUT_MS,
  RETRY_DELAYS_MS,
} from "../core/use-cases/sync";
export type { SyncResult } from "../core/use-cases/sync";

/** Everything a caller may replace; the defaults talk to the live site. */
export interface SyncDeps {
  baseUrl?: string;
  fetchPage?: (url: string) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  pid?: number | null;
  log?: (line: string) => void;
  /** How long one request may take before it counts as failed. */
  timeoutMs?: number;
  /** Leaves the contact images unread; `npm run sync -- --no-ocr`. */
  skipOcr?: boolean;
  /** A test passes its own engine; the default is the real tesseract one. */
  ocr?: { engine?: OcrEngine; engineVersion?: string };
}

/** Runs the shared crawl against the desktop database, HTTP and OCR engine. */
export async function runSync(
  db: Database.Database,
  deps: SyncDeps = {},
): Promise<SyncResult> {
  const http: HttpPort =
    deps.fetchPage !== undefined
      ? { getText: (url: string) => deps.fetchPage!(url) }
      : createNodeHttp();
  const coreDeps: RunSyncDeps = {
    http,
    hash: createNodeHash(),
    baseUrl: deps.baseUrl,
    sleep: deps.sleep,
    now: deps.now,
    pid: deps.pid === undefined ? process.pid : deps.pid,
    log: deps.log,
    timeoutMs: deps.timeoutMs,
    skipOcr: deps.skipOcr,
    ocr: {
      engine: deps.ocr?.engine,
      createEngine,
      engineVersion: deps.ocr?.engineVersion ?? OCR_ENGINE,
    },
  };
  return runCoreSync(createDesktopRepositories(db), coreDeps);
}
