/**
 * Contact recognition: the images bobr.by draws instead of plain text.
 *
 * The site renders every phone number and e-mail address as a tiny PNG
 * (140x28 and 280x26) and puts it into the card. This module turns such an
 * image into text with `tesseract.js`, using the bag of tricks measured in
 * `docs/superpowers/plans/2026-12-09-phase-4-contact-recognition.md`:
 * fourfold nearest-neighbour upscale, greyscale, normalise, no threshold, the
 * `4.0.0_best_int` English model and single-line page segmentation.
 *
 * Design: `DESIGN_DOCUMENT_BOBRBY_VACANCIES.md` §10; what the code does:
 * `docs/architecture/sync-pipeline.md`.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import type Database from "better-sqlite3";
import sharp from "sharp";
import { PSM, createWorker, type Worker } from "tesseract.js";

import { validateContact, type ContactKind } from "./ocr-validate";

/** How much the image is enlarged before the engine sees it. */
export const UPSCALE = 4;

/** The model variant the measurement picked: small download, accurate here. */
export const MODEL_VARIANT = "4.0.0_best_int";

const require = createRequire(import.meta.url);

function packageDir(name: string): string {
  return dirname(require.resolve(`${name}/package.json`));
}

/**
 * The cache key of every recognition. It carries everything that changes the
 * result — the engine version, the model and the preprocessing — so changing
 * any of them invalidates every `ocr_cache` row at once.
 */
export const OCR_ENGINE = [
  `tesseract.js@${(require("tesseract.js/package.json") as { version: string }).version}`,
  MODEL_VARIANT,
  `x${UPSCALE}-nearest-grey-normalise-median3-psm7`,
].join("+");

/** Characters each kind of contact can possibly contain. */
const WHITELIST: Record<ContactKind, string> = {
  phone: "0123456789+()- ",
  email: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-",
};

/**
 * The pixels the engine reads: filtered, enlarged, greyscale, contrast-stretched.
 *
 * Two measured traps: a hard threshold turns the thin anti-aliased e-mail
 * glyphs into dots, and without the median filter a 7-digit group is read as
 * eight digits on a visible share of the phones (the engine splits a `9`).
 * `sharp` applies the filter to the source pixels, before the upscale — the
 * order of the calls does not change that — which is what removes the noise the
 * engine mistakes for a digit. The filter took the sample set from 9/10 to
 * 10/10 and the live corpus from 827/839 to 839/839 valid phones and e-mails.
 */
export async function prepareImage(bytes: Buffer): Promise<Buffer> {
  const meta = await sharp(bytes).metadata();
  const width = (meta.width ?? 140) * UPSCALE;
  return sharp(bytes)
    .resize({ width, kernel: "nearest" })
    .greyscale()
    .normalise()
    .median(3)
    // One channel, not four: the engine ignores colour anyway, and the PNG is
    // a quarter of the size.
    .toColourspace("b-w")
    .png()
    .toBuffer();
}

/** What the OCR pass needs from the engine; a test can pass its own. */
export interface OcrEngine {
  /** Raw text of one contact image, or a rejection when the engine broke. */
  recognise(bytes: Buffer, kind: ContactKind): Promise<string>;
  close(): Promise<void>;
}

/**
 * Starts the engine on first use and keeps one worker per contact kind: each
 * kind sets its own character whitelist, and a worker is expensive to build
 * (it loads the 3 MB model). Calls on one worker are chained, because a
 * tesseract worker reads one image at a time.
 */
export function createEngine(): OcrEngine {
  const workers = new Map<ContactKind, Promise<Worker>>();
  const tails = new Map<ContactKind, Promise<unknown>>();

  async function workerFor(kind: ContactKind): Promise<Worker> {
    let worker = workers.get(kind);
    if (worker === undefined) {
      worker = createWorker("eng", 1, {
        langPath: join(packageDir("@tesseract.js-data/eng"), MODEL_VARIANT),
        gzip: true,
        // The model is shipped with the project: never download it again.
        cacheMethod: "none",
        logger: (): void => {},
      }).then(async (created) => {
        await created.setParameters({
          tessedit_char_whitelist: WHITELIST[kind],
          tessedit_pageseg_mode: PSM.SINGLE_LINE,
          preserve_interword_spaces: "1",
        });
        return created;
      });
      workers.set(kind, worker);
    }
    return worker;
  }

  return {
    async recognise(bytes: Buffer, kind: ContactKind): Promise<string> {
      const run = async (): Promise<string> => {
        const worker = await workerFor(kind);
        const { data } = await worker.recognize(await prepareImage(bytes));
        return data.text.replace(/\s+/g, " ").trim();
      };
      const previous = tails.get(kind) ?? Promise.resolve();
      const next = previous.then(run, run);
      tails.set(kind, next.catch(() => undefined));
      return next;
    },

    async close(): Promise<void> {
      for (const worker of workers.values()) {
        try {
          await (await worker).terminate();
        } catch {
          // A worker that never started has nothing to stop.
        }
      }
      workers.clear();
      tails.clear();
    },
  };
}

/** One `ocr_cache` row of the current engine version. */
interface CacheRow {
  imageHash: string;
  kind: ContactKind;
  text: string;
  valid: number;
}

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
  onProgress?: (done: number, total: number) => void;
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
const MAX_ATTEMPTS = 3;

/** Stops the pass when a broken engine fails this many images in a row. */
const ABORT_AFTER_FAILURES = 3;

/** A single recognition that takes longer than this counts as a failure. */
const RECOGNISE_TIMEOUT_MS = 60_000;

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
 * Fills `vacancy_contacts` with text from the images the crawl collected.
 *
 * Runs after the crawl wrote its cards, in three steps: every cache entry of
 * this engine version is copied onto the contact rows that still lack it (a
 * vacancy seen for the first time with an already-known image costs nothing),
 * then every image without a usable cache entry is recognised once, and its
 * result is written to `ocr_cache` and to every contact row that carries the
 * same image.
 *
 * The pass never throws: a broken engine is reported in `error`, an unreadable
 * image is counted and retried by a later sync.
 */
export async function runOcrPass(
  db: Database.Database,
  options: OcrPassOptions,
): Promise<OcrPassResult> {
  const engineVersion = options.engineVersion ?? OCR_ENGINE;
  const owned = options.engine === undefined;
  const engine = options.engine ?? createEngine();
  const concurrency = Math.max(1, options.concurrency ?? 2);
  const createdAt = (options.now ?? ((): Date => new Date()))().toISOString();

  const cacheUpsert = db.prepare(
    `INSERT INTO ocr_cache (image_hash, engine, kind, text, valid, attempts, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(image_hash, engine) DO UPDATE SET
       kind = excluded.kind,
       text = excluded.text,
       valid = excluded.valid,
       attempts = attempts + 1,
       created_at = excluded.created_at`,
  );
  // Only rows whose text actually changes are written: a cache that is already
  // copied onto a thousand contacts costs no writes at all.
  const contactUpdate = db.prepare(
    `UPDATE vacancy_contacts SET value = ?, value_raw = ?, valid = ?
     WHERE image_hash = ?
       AND (value IS NOT ? OR value_raw IS NOT ? OR valid IS NOT ?)`,
  );

  function writeContact(imageHash: string, kind: ContactKind, text: string): void {
    const { value, valid } = validateContact(kind, text);
    contactUpdate.run(value, text, valid ? 1 : 0, imageHash, value, text, valid ? 1 : 0);
  }

  /** A freshly recognised image: its cache entry is written and counted. */
  function writeResult(imageHash: string, kind: ContactKind, text: string): void {
    const { value, valid } = validateContact(kind, text);
    cacheUpsert.run(imageHash, engineVersion, kind, text, valid ? 1 : 0, createdAt);
    contactUpdate.run(value, text, valid ? 1 : 0, imageHash, value, text, valid ? 1 : 0);
  }

  /**
   * The engine threw on this image: it spends one attempt and keeps no text, so
   * the three-attempt budget still ends and the contacts stay without a value.
   */
  function recordFailure(imageHash: string, kind: ContactKind): void {
    cacheUpsert.run(imageHash, engineVersion, kind, "", 0, createdAt);
  }

  let done = 0;
  let failed = 0;
  let error: string | null = null;

  try {
    // Step 1: what this engine version already knows.
    const cached = db
      .prepare("SELECT image_hash AS imageHash, kind, text, valid FROM ocr_cache WHERE engine = ?")
      .all(engineVersion) as CacheRow[];
    const fillFromCache = db.transaction(() => {
      // An empty text is the mark of an image the engine could not read at all:
      // it has nothing to show and only spends attempts.
      for (const row of cached) {
        if (row.text !== "") writeContact(row.imageHash, row.kind, row.text);
      }
    });
    fillFromCache();

    // Step 2: what still needs reading. An invalid result is retried until its
    // third attempt, so one unlucky pass does not freeze a wrong number.
    const candidates = db
      .prepare(
        `SELECT DISTINCT c.image_hash AS imageHash, c.kind AS kind
         FROM vacancy_contacts c
         LEFT JOIN ocr_cache k ON k.image_hash = c.image_hash AND k.engine = ?
         WHERE k.image_hash IS NULL OR (k.valid = 0 AND k.attempts < ${MAX_ATTEMPTS})
         ORDER BY c.image_hash`,
      )
      .all(engineVersion) as Array<{ imageHash: string; kind: ContactKind }>;

    const queue = candidates.filter((candidate) => options.images.has(candidate.imageHash));
    const total = queue.length;
    let next = 0;
    let consecutiveFailures = 0;
    let aborted = false;

    const worker = async (): Promise<void> => {
      for (;;) {
        if (aborted) return;
        const index = next;
        next += 1;
        const candidate = queue[index];
        if (candidate === undefined) return;

        try {
          const bytes = options.images.get(candidate.imageHash) as Buffer;
          const text = await withDeadline(
            engine.recognise(bytes, candidate.kind),
            options.recogniseTimeoutMs ?? RECOGNISE_TIMEOUT_MS,
          );
          // A write failure is the database's problem, not the engine's: let it
          // out and report it like any other image failure.
          db.transaction(() => writeResult(candidate.imageHash, candidate.kind, text))();
          consecutiveFailures = 0;
          done += 1;
        } catch (thrown) {
          failed += 1;
          consecutiveFailures += 1;
          error = thrown instanceof Error ? thrown.message : String(thrown);
          // An image that makes the engine throw must spend its attempts like a
          // bad reading does, or it stays a candidate forever and is retried by
          // every sync.
          db.transaction(() => recordFailure(candidate.imageHash, candidate.kind))();
          // A model that cannot load fails everything: stop instead of grinding
          // through a thousand images. A few unreadable ones among good results
          // never abort, so the rest of the queue is still read.
          if (done === 0 && consecutiveFailures >= ABORT_AFTER_FAILURES) aborted = true;
        }

        options.onProgress?.(done, total);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
    return { done, total, failed, error };
  } finally {
    if (owned) await engine.close();
  }
}
