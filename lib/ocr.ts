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

import sharp from "sharp";
import { createWorker, type Worker } from "tesseract.js";

import type { ContactKind } from "./ocr-validate";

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
  `x${UPSCALE}-nearest-grey-normalise-psm7`,
].join("+");

/** Characters each kind of contact can possibly contain. */
const WHITELIST: Record<ContactKind, string> = {
  phone: "0123456789+()- ",
  email: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-",
};

/**
 * The pixels the engine reads: enlarged, greyscale, contrast-stretched.
 *
 * A hard threshold was measured and dropped: it turns the thin anti-aliased
 * e-mail glyphs into dots and costs half of the addresses.
 */
export async function prepareImage(bytes: Buffer): Promise<Buffer> {
  const meta = await sharp(bytes).metadata();
  const width = (meta.width ?? 140) * UPSCALE;
  return sharp(bytes)
    .resize({ width, kernel: "nearest" })
    .greyscale()
    .normalise()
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
          tessedit_pageseg_mode: "7",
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
