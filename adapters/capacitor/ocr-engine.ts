import { PSM, createWorker } from "tesseract.js";

import type { ContactKind } from "../../core/domain/ocr-validate";
import type { OcrEngine } from "../../core/ports/ocr";
import { preprocessPixels } from "./ocr-preprocess";

/** The part of a tesseract.js worker this engine drives. */
export interface OcrWorkerLike {
  setParameters(params: Record<string, string>): Promise<unknown>;
  recognize(image: unknown): Promise<{ data: { text: string } }>;
  terminate(): Promise<unknown>;
}

export type WorkerFactory = (
  langs: string,
  oem: number,
  options: Record<string, unknown>,
) => Promise<OcrWorkerLike>;

export interface WasmEngineOptions {
  /** Base URL of the app's bundled assets; defaults to the document base. */
  assetsBaseUrl?: string;
  /** A test supplies a fake worker; the real one is tesseract.js in a Web Worker. */
  workerFactory?: WorkerFactory;
  /** A test replaces the canvas preparation; the real one is `prepareImage`. */
  prepareImage?: (bytes: Uint8Array) => Promise<Blob>;
}

/** Characters each kind of contact can possibly contain (same sets as the desktop engine). */
const WHITELIST: Record<ContactKind, string> = {
  phone: "0123456789+()- ",
  email: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-",
};

function defaultAssetsBase(): string {
  if (typeof document !== "undefined") return new URL("./", document.baseURI).href;
  return "https://localhost/";
}

const defaultWorkerFactory: WorkerFactory = (langs, oem, options) =>
  createWorker(langs, oem, options as never) as unknown as Promise<OcrWorkerLike>;

/**
 * The pixels the engine reads: the PNG is drawn onto a white-filled canvas
 * (contact PNGs are transparent behind the glyphs, and a transparent canvas
 * reads as black), then the shared pixel pipeline runs and the result is
 * encoded back to a PNG Blob for the worker.
 */
export async function prepareImage(bytes: Uint8Array): Promise<Blob> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: "image/png" }));
  try {
    const source = document.createElement("canvas");
    source.width = bitmap.width;
    source.height = bitmap.height;
    const context = source.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("canvas 2d context is not available");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, source.width, source.height);
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, source.width, source.height);
    const prepared = preprocessPixels(pixels.data, source.width, source.height);

    const output = document.createElement("canvas");
    output.width = prepared.width;
    output.height = prepared.height;
    const outputContext = output.getContext("2d");
    if (outputContext === null) throw new Error("canvas 2d context is not available");
    const rgba = new Uint8ClampedArray(prepared.width * prepared.height * 4);
    for (let i = 0; i < prepared.data.length; i += 1) {
      const value = prepared.data[i];
      const offset = i * 4;
      rgba[offset] = value;
      rgba[offset + 1] = value;
      rgba[offset + 2] = value;
      rgba[offset + 3] = 255;
    }
    outputContext.putImageData(new ImageData(rgba, prepared.width, prepared.height), 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/png"));
    if (blob === null) throw new Error("could not encode the prepared image");
    return blob;
  } finally {
    bitmap.close();
  }
}

/**
 * The WASM OCR engine: tesseract.js in a Web Worker, the model and core loaded
 * from the app's own assets (no CDN, works offline), one worker per contact
 * kind with its character whitelist, calls on one worker chained.
 */
export function createWasmEngine(options: WasmEngineOptions = {}): OcrEngine {
  const base = options.assetsBaseUrl ?? defaultAssetsBase();
  const asset = (path: string): string => new URL(path, base).href;
  const factory = options.workerFactory ?? defaultWorkerFactory;
  const prepare = options.prepareImage ?? prepareImage;
  const workers = new Map<ContactKind, Promise<OcrWorkerLike>>();
  const tails = new Map<ContactKind, Promise<unknown>>();

  async function workerFor(kind: ContactKind): Promise<OcrWorkerLike> {
    let worker = workers.get(kind);
    if (worker === undefined) {
      worker = factory("eng", 1, {
        workerPath: asset("tesseract/worker.min.js"),
        corePath: asset("tesseract"),
        langPath: asset("tessdata"),
        // The model ships raw in the APK: Android build tools gunzip assets and
        // drop the .gz name, so the engine must not expect a gzip file.
        gzip: false,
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
        const { data } = await worker.recognize(await prepare(bytes));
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
