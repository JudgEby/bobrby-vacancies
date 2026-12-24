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

/** How many OCR workers the phone runs at once. */
export const OCR_WORKERS = 2;

export interface WasmEngineOptions {
  /** Base URL of the app's bundled assets; defaults to the document base. */
  assetsBaseUrl?: string;
  /** A test supplies a fake worker; the real one is tesseract.js in a Web Worker. */
  workerFactory?: WorkerFactory;
  /** A test replaces the canvas preparation; the real one is `prepareImage`. */
  prepareImage?: (bytes: Uint8Array) => Promise<Uint8Array>;
  /** Shared workers in the pool; defaults to `OCR_WORKERS` (two). */
  workers?: number;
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
 * Decodes a `data:image/png;base64,...` URL into the PNG file bytes. The canvas
 * is encoded with `toDataURL`, not `toBlob`: inside a real sync the WebView held
 * `toBlob` for about four seconds per image while `toDataURL` stayed at ~20 ms,
 * and tesseract.js takes PNG bytes as they are.
 */
export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) throw new Error("could not encode the prepared image");
  let binary: string;
  try {
    binary = atob(dataUrl.slice(prefix.length));
  } catch {
    throw new Error("could not encode the prepared image");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * The pixels the engine reads: the PNG is drawn onto a white-filled canvas
 * (contact PNGs are transparent behind the glyphs, and a transparent canvas
 * reads as black), then the shared pixel pipeline runs and the result is
 * encoded back to PNG bytes for the worker.
 */
export async function prepareImage(bytes: Uint8Array): Promise<Uint8Array> {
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
    return dataUrlToBytes(output.toDataURL("image/png"));
  } finally {
    bitmap.close();
  }
}

interface PoolSlot {
  worker: Promise<OcrWorkerLike>;
  /** The kind whose character whitelist the worker currently carries. */
  kind: ContactKind | null;
  busy: boolean;
  /** Set when the worker never started and the slot left the pool. */
  dead: boolean;
}

interface Waiter {
  resolve: (slot: PoolSlot) => void;
  reject: (error: Error) => void;
}

/**
 * The WASM OCR engine: tesseract.js in a pool of shared Web Workers (two by
 * default), the model and core loaded from the app's own assets (no CDN, works
 * offline). Each job prepares its image, takes a free worker, switches the
 * worker's character whitelist when the contact kind changes and gives the
 * worker back.
 */
export function createWasmEngine(options: WasmEngineOptions = {}): OcrEngine {
  const base = options.assetsBaseUrl ?? defaultAssetsBase();
  const asset = (path: string): string => new URL(path, base).href;
  const factory = options.workerFactory ?? defaultWorkerFactory;
  const prepare = options.prepareImage ?? prepareImage;
  const size = Math.max(1, options.workers ?? OCR_WORKERS);
  const workerOptions = {
    workerPath: asset("tesseract/worker.min.js"),
    corePath: asset("tesseract"),
    langPath: asset("tessdata"),
    // The model ships raw in the APK: Android build tools gunzip assets and
    // drop the .gz name, so the engine must not expect a gzip file.
    gzip: false,
    cacheMethod: "none",
    logger: (): void => {},
  };
  const slots: PoolSlot[] = [];
  const waiting: Waiter[] = [];
  let closed = false;

  function makeSlot(): PoolSlot {
    const slot: PoolSlot = {
      worker: factory("eng", 1, workerOptions).then(async (created) => {
        try {
          await created.setParameters({
            tessedit_pageseg_mode: PSM.SINGLE_LINE,
            preserve_interword_spaces: "1",
          });
        } catch (error) {
          try {
            await created.terminate();
          } catch {
            // The half-started worker is being discarded anyway.
          }
          throw error;
        }
        return created;
      }),
      kind: null,
      busy: true,
      dead: false,
    };
    slots.push(slot);
    return slot;
  }

  function acquire(): Promise<PoolSlot> {
    if (closed) return Promise.reject(new Error("OCR engine is closed"));
    const idle = slots.find((slot) => !slot.busy);
    if (idle !== undefined) {
      idle.busy = true;
      return Promise.resolve(idle);
    }
    if (slots.length < size) return Promise.resolve(makeSlot());
    return new Promise<PoolSlot>((resolve, reject) => {
      waiting.push({ resolve, reject });
    });
  }

  /** A worker that never started leaves the pool so the next job starts a fresh one. */
  function dropSlot(slot: PoolSlot): void {
    slot.dead = true;
    const index = slots.indexOf(slot);
    if (index >= 0) slots.splice(index, 1);
  }

  function release(slot: PoolSlot): void {
    const next = waiting.shift();
    if (slot.dead) {
      // The slot is gone from the pool: its waiter gets a fresh worker instead.
      if (next !== undefined) next.resolve(makeSlot());
      return;
    }
    if (next !== undefined) next.resolve(slot);
    else slot.busy = false;
  }

  return {
    async recognise(bytes: Uint8Array, kind: ContactKind): Promise<string> {
      const prepared = await prepare(bytes);
      const slot = await acquire();
      let worker: OcrWorkerLike;
      try {
        worker = await slot.worker;
      } catch (error) {
        dropSlot(slot);
        release(slot);
        throw error;
      }
      try {
        if (slot.kind !== kind) {
          await worker.setParameters({ tessedit_char_whitelist: WHITELIST[kind] });
          slot.kind = kind;
        }
        const { data } = await worker.recognize(prepared);
        return data.text.replace(/\s+/g, " ").trim();
      } finally {
        release(slot);
      }
    },

    async close(): Promise<void> {
      closed = true;
      const pending = waiting.splice(0, waiting.length);
      for (const waiter of pending) waiter.reject(new Error("OCR engine is closed"));
      const closing = slots.splice(0, slots.length);
      for (const slot of closing) {
        try {
          await (await slot.worker).terminate();
        } catch {
          // A worker that never started has nothing to stop.
        }
      }
    },
  };
}
