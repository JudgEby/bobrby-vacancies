/**
 * Contact recognition: the images bobr.by draws instead of plain text.
 *
 * The pass itself lives in the shared core; this module is the desktop
 * compatibility facade that supplies the real tesseract.js engine and the
 * `better-sqlite3` repositories.
 *
 * Design: `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` §10; what the code does:
 * `docs/architecture/sync-pipeline.md`.
 */
import type Database from "better-sqlite3";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import { createEngine, OCR_ENGINE } from "../adapters/desktop/ocr-engine";
import type { OcrEngine } from "../core/ports/ocr";
import {
  runOcrPass as runCoreOcrPass,
  type OcrPassResult,
} from "../core/use-cases/ocr-pass";

export {
  MODEL_VARIANT,
  OCR_ENGINE,
  UPSCALE,
  createEngine,
  prepareImage,
} from "../adapters/desktop/ocr-engine";
export type { OcrEngine } from "../core/ports/ocr";
export type { OcrPassResult } from "../core/use-cases/ocr-pass";

export interface OcrPassOptions {
  /** PNG bytes by `image_hash`: the crawl keeps them in memory for this pass. */
  images: Map<string, Buffer>;
  /** A test passes its own; by default a real engine is created and closed. */
  engine?: OcrEngine;
  /** Overrides `OCR_ENGINE`, which is the cache key. */
  engineVersion?: string;
  /** Images read at the same time; two is enough for a CPU-bound engine. */
  concurrency?: number;
  now?: () => Date;
  /** Progress after each image; `done` never decreases. */
  onProgress?: (done: number, total: number) => void | Promise<void>;
  /** A recognition slower than this counts as failed. */
  recogniseTimeoutMs?: number;
}

/** Runs the shared OCR pass against the desktop database and engine. */
export async function runOcrPass(
  db: Database.Database,
  options: OcrPassOptions,
): Promise<OcrPassResult> {
  const images = new Map<string, Uint8Array>();
  for (const [hash, bytes] of options.images) images.set(hash, bytes);
  return runCoreOcrPass(createDesktopRepositories(db), {
    images,
    engine: options.engine,
    createEngine,
    engineVersion: options.engineVersion ?? OCR_ENGINE,
    concurrency: options.concurrency,
    now: options.now,
    onProgress: options.onProgress,
    recogniseTimeoutMs: options.recogniseTimeoutMs,
  });
}
