/**
 * The desktop OCR engine: sharp image preparation and tesseract.js workers,
 * implementing the shared `OcrEngine` port.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import sharp from "sharp";
import { PSM, createWorker, type Worker } from "tesseract.js";

import type { ContactKind } from "../../core/domain/ocr-validate";
import type { OcrEngine } from "../../core/ports/ocr";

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
export async function prepareImage(bytes: Uint8Array): Promise<Buffer> {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const meta = await sharp(input).metadata();
  const width = (meta.width ?? 140) * UPSCALE;
  return sharp(input)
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
    async recognise(bytes: Uint8Array, kind: ContactKind): Promise<string> {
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
