import { validateContact, type ContactKind } from "../domain/ocr-validate";
import type { OcrEngine } from "../ports/ocr";
import type {
  ContactTextUpdate,
  OcrCacheWrite,
  Repositories,
} from "../ports/repositories";

export interface OcrPassOptions {
  /** PNG bytes by `image_hash`: the crawl keeps them in memory for this pass. */
  images: Map<string, Uint8Array>;
  /** A test passes its own; otherwise `createEngine` makes the platform engine. */
  engine?: OcrEngine;
  /** Factory used only when no `engine` is given; the pass closes what it created. */
  createEngine?: () => OcrEngine;
  /** The cache key: every cache read and write is scoped to this string. */
  engineVersion: string;
  /** Images read at the same time; two is enough for a CPU-bound engine. */
  concurrency?: number;
  now?: () => Date;
  /** Progress after each image; `done` never decreases. */
  onProgress?: (done: number, total: number) => void | Promise<void>;
  /** A recognition slower than this counts as failed. */
  recogniseTimeoutMs?: number;
}

export interface OcrPassResult {
  /** Images recognised by the engine in this pass. */
  done: number;
  /** Images this pass set out to read. */
  total: number;
  /** Images the engine could not read at all. */
  failed: number;
  /** The last engine error, when any; the pass never throws. */
  error: string | null;
}

/** How many times a bad recognition is retried before it is left alone. */
export const OCR_MAX_ATTEMPTS = 3;

/** Stops the pass when a broken engine fails this many images in a row. */
export const OCR_ABORT_AFTER_FAILURES = 3;

/** A single recognition that takes longer than this counts as a failure. */
export const OCR_RECOGNISE_TIMEOUT_MS = 60_000;

/**
 * How many recognition results are buffered before one database write. A
 * crash loses at most this many results; the next sync reads them again.
 */
export const OCR_WRITE_BATCH = 25;

interface PendingOcrResult {
  imageHash: string;
  kind: ContactKind;
  text: string;
  value: string | null;
  valid: boolean;
  failed: boolean;
}

/** Resolves with the promise, or rejects when the deadline passes first. */
async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`recognition took longer than ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fills contact rows with text from the images the crawl collected.
 *
 * Runs after the crawl wrote its cards, in three steps: every cache entry of
 * this engine version is copied onto the contact rows that still lack it (a
 * vacancy seen for the first time with an already-known image costs nothing),
 * then every image without a usable cache entry is recognised once, and its
 * result is written to the OCR cache and to every contact row that carries the
 * same image.
 *
 * Engine failures are reported in `error` and never reject: an unreadable image
 * is counted and retried by a later sync.
 */
export async function runOcrPass(
  repos: Repositories,
  options: OcrPassOptions,
): Promise<OcrPassResult> {
  const engineVersion = options.engineVersion;
  const owned = options.engine === undefined;
  const engine = options.engine ?? options.createEngine?.();
  if (engine === undefined) {
    throw new Error("ocr pass needs an engine or a createEngine factory");
  }
  const concurrency = Math.max(1, options.concurrency ?? 2);
  const createdAt = (options.now ?? ((): Date => new Date()))().toISOString();

  const pending: PendingOcrResult[] = [];
  let writeChain: Promise<void> = Promise.resolve();
  let done = 0;
  let failed = 0;
  let consecutiveFailures = 0;
  let aborted = false;
  let error: string | null = null;

  async function writeBatch(batch: PendingOcrResult[]): Promise<void> {
    const cacheEntries: OcrCacheWrite[] = [];
    const textUpdates: ContactTextUpdate[] = [];
    for (const item of batch) {
      if (item.failed) {
        cacheEntries.push({
          imageHash: item.imageHash,
          engine: engineVersion,
          kind: item.kind,
          text: "",
          valid: false,
          createdAt,
        });
        continue;
      }
      cacheEntries.push({
        imageHash: item.imageHash,
        engine: engineVersion,
        kind: item.kind,
        text: item.text,
        valid: item.valid,
        createdAt,
      });
      textUpdates.push({
        imageHash: item.imageHash,
        value: item.value,
        valueRaw: item.text,
        valid: item.valid,
      });
    }
    await repos.transaction(async (tx) => {
      await tx.ocr.upsertCaches(cacheEntries);
      if (textUpdates.length > 0) await tx.ocr.applyContactTexts(textUpdates);
    });
  }

  function queueBatch(batch: PendingOcrResult[]): Promise<void> {
    writeChain = writeChain.then(async () => {
      try {
        await writeBatch(batch);
      } catch (writeError) {
        // A database write failure belongs to the images in this batch, the
        // same way a failed per-image write was counted before batching. Try
        // to store their failed attempts; if the database still refuses, the
        // next sync reads those images again instead of failing the run.
        error = writeError instanceof Error ? writeError.message : String(writeError);
        const retries: PendingOcrResult[] = [];
        for (const item of batch) {
          if (item.failed) continue;
          done = Math.max(0, done - 1);
          failed += 1;
          consecutiveFailures += 1;
          retries.push({ ...item, text: "", value: null, valid: false, failed: true });
        }
        if (done === 0 && consecutiveFailures >= OCR_ABORT_AFTER_FAILURES) aborted = true;
        if (retries.length > 0) {
          try {
            await writeBatch(retries);
          } catch {
            // The results stay uncached and are retried by the next sync.
          }
        }
      }
    });
    return writeChain;
  }

  async function queueResult(item: PendingOcrResult): Promise<void> {
    pending.push(item);
    if (pending.length >= OCR_WRITE_BATCH) {
      const batch = pending.splice(0, pending.length);
      await queueBatch(batch);
    }
  }

  try {
    // Step 1: what this engine version already knows.
    const cached = await repos.ocr.readCache(engineVersion);
    if (cached.length > 0) {
      const updates: ContactTextUpdate[] = [];
      for (const row of cached) {
        // An empty text is the mark of an image the engine could not read at
        // all: it has nothing to show and only spends attempts.
        if (row.text === "") continue;
        const { value, valid } = validateContact(row.kind, row.text);
        updates.push({ imageHash: row.imageHash, value, valueRaw: row.text, valid });
      }
      if (updates.length > 0) {
        await repos.transaction(async (tx) => {
          await tx.ocr.applyContactTexts(updates);
        });
      }
    }

    // Step 2: what still needs reading. An invalid result is retried until its
    // third attempt, so one unlucky pass does not freeze a wrong number.
    const candidates = await repos.ocr.findCandidates(engineVersion, OCR_MAX_ATTEMPTS);
    const queue = candidates.filter((candidate) => options.images.has(candidate.imageHash));
    const total = queue.length;
    let next = 0;

    const worker = async (): Promise<void> => {
      for (;;) {
        if (aborted) return;
        const index = next;
        next += 1;
        const candidate = queue[index];
        if (candidate === undefined) return;

        let item: PendingOcrResult;
        try {
          const bytes = options.images.get(candidate.imageHash) as Uint8Array;
          const text = await withDeadline(
            engine.recognise(bytes, candidate.kind),
            options.recogniseTimeoutMs ?? OCR_RECOGNISE_TIMEOUT_MS,
          );
          const { value, valid } = validateContact(candidate.kind, text);
          item = {
            imageHash: candidate.imageHash,
            kind: candidate.kind,
            text,
            value,
            valid,
            failed: false,
          };
          consecutiveFailures = 0;
          done += 1;
        } catch (thrown) {
          failed += 1;
          consecutiveFailures += 1;
          error = thrown instanceof Error ? thrown.message : String(thrown);
          // An image that makes the engine throw must spend its attempts like
          // a bad reading does, or it stays a candidate forever and is retried
          // by every sync.
          item = {
            imageHash: candidate.imageHash,
            kind: candidate.kind,
            text: "",
            value: null,
            valid: false,
            failed: true,
          };
          // A model that cannot load fails everything: stop instead of grinding
          // through a thousand images. A few unreadable ones among good results
          // never abort, so the rest of the queue is still read.
          if (done === 0 && consecutiveFailures >= OCR_ABORT_AFTER_FAILURES) aborted = true;
        }

        await queueResult(item);
        try {
          await options.onProgress?.(done, total);
        } catch {
          // A progress-report failure is not an image failure.
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
    const rest = pending.splice(0, pending.length);
    if (rest.length > 0) await queueBatch(rest);
    await writeChain;
    return { done, total, failed, error };
  } finally {
    if (owned) await engine.close();
  }
}
