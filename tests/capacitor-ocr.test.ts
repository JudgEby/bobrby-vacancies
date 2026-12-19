import { describe, expect, it } from "vitest";

import { OCR_ENGINE } from "../adapters/desktop/ocr-engine";
import {
  createWasmEngine,
  type OcrWorkerLike,
  type WorkerFactory,
} from "../adapters/capacitor/ocr-engine";
import { OCR_ENGINE_WASM } from "../adapters/capacitor/ocr-key";
import {
  median3,
  normalise,
  preprocessPixels,
  toGreyscale,
  upscaleNearest,
} from "../adapters/capacitor/ocr-preprocess";

const bytes = new Uint8Array([1, 2, 3, 4]);

describe("capacitor OCR cache key", () => {
  it("marks the phone engine as a WASM variant distinct from the desktop key", () => {
    expect(OCR_ENGINE_WASM).not.toBe(OCR_ENGINE);
    expect(OCR_ENGINE_WASM).toBe(
      "tesseract.js@7.0.0+4.0.0_best_int+wasm-x4-grey-normalise-median3-psm7",
    );
    expect(OCR_ENGINE_WASM).toContain("+wasm-");
    expect(OCR_ENGINE_WASM).toContain("tesseract.js@7.0.0");
    expect(OCR_ENGINE_WASM).toContain("4.0.0_best_int");
  });
});

describe("capacitor pixel preprocessing", () => {
  it("turns RGBA pixels into greyscale with the luma weights", () => {
    const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
    expect(Array.from(toGreyscale(rgba))).toEqual([255, 0, 76]);
  });

  it("stretches the grey range to 0..255 and leaves a flat image alone", () => {
    expect(Array.from(normalise(Uint8Array.from([10, 20, 30])))).toEqual([0, 128, 255]);
    expect(Array.from(normalise(Uint8Array.from([5, 5, 5])))).toEqual([5, 5, 5]);
  });

  it("removes a single spike pixel with the 3x3 median and copies the border", () => {
    const flat = new Uint8Array([100, 100, 100, 100]);
    expect(Array.from(median3(flat, 2, 2))).toEqual([100, 100, 100, 100]);

    const grid = new Uint8Array([10, 20, 30, 40, 200, 50, 60, 70, 80]);
    const result = median3(grid, 3, 3);
    expect(result[4]).toBe(50);
    expect(result[0]).toBe(10);
    expect(result[2]).toBe(30);
    expect(result[6]).toBe(60);
    expect(result[8]).toBe(80);
  });

  it("upscales by repeating every pixel in a scale x scale block", () => {
    const result = upscaleNearest(Uint8Array.from([1, 2, 3, 4]), 2, 2, 2);
    expect(result.width).toBe(4);
    expect(result.height).toBe(4);
    expect(Array.from(result.data)).toEqual([
      1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4, 3, 3, 4, 4,
    ]);
  });

  it("upscales, greys, stretches and medians in the prototype's canvas order", () => {
    const rgba = new Uint8ClampedArray(3 * 3 * 4);
    for (let i = 0; i < 9; i += 1) {
      const v = i === 4 ? 250 : 40 + (i % 3) * 20;
      rgba.set([v, v, v, 255], i * 4);
    }
    const result = preprocessPixels(rgba, 3, 3);
    expect(result.width).toBe(12);
    expect(result.height).toBe(12);
    // Top-left pixel is the stretched minimum; the last border pixel is 80 -> 49.
    expect(result.data[0]).toBe(0);
    expect(result.data[result.data.length - 1]).toBe(49);
    // The 250 spike is enlarged first, so the middle of its 4x4 block survives
    // the median (a source-size median would have erased it everywhere).
    expect(result.data[5 * 12 + 5]).toBe(255);
    expect(result.data[6 * 12 + 6]).toBe(255);
    // At the block's corner the 3x3 window reaches the 24-valued neighbours.
    expect(result.data[4 * 12 + 4]).toBe(24);
  });
});

interface FakeWorker extends OcrWorkerLike {
  log: string[];
  params: Record<string, unknown>[];
  terminated: boolean;
}

function makeFakeWorker(log: string[], delays: number[] = []): FakeWorker {
  let calls = 0;
  const worker: FakeWorker = {
    log,
    params: [],
    terminated: false,
    async setParameters(parameters) {
      worker.params.push(parameters);
      return {};
    },
    async recognize(image) {
      const index = calls;
      calls += 1;
      const delay = delays[index] ?? 0;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      const label = (image as { label?: string }).label ?? "image";
      log.push(label);
      return { data: { text: `  ${label}   text  ` } };
    },
    async terminate() {
      worker.terminated = true;
    },
  };
  return worker;
}

describe("capacitor WASM OCR engine", () => {
  it("loads worker, core and raw model locally and sets the whitelist per kind", async () => {
    const log: string[] = [];
    const created: { lang: string; oem: number; options: Record<string, unknown>; worker: FakeWorker }[] =
      [];
    const factory: WorkerFactory = async (lang, oem, options) => {
      const worker = makeFakeWorker(log);
      created.push({ lang, oem, options, worker });
      return worker;
    };
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: factory,
      prepareImage: async (input) => new Blob([input as BlobPart]),
    });

    const text = await engine.recognise(bytes, "phone");
    expect(text).toBe("image text");

    expect(created[0].lang).toBe("eng");
    expect(created[0].oem).toBe(1);
    expect(created[0].options).toEqual({
      workerPath: "https://localhost/tesseract/worker.min.js",
      corePath: "https://localhost/tesseract",
      langPath: "https://localhost/tessdata",
      gzip: false,
      cacheMethod: "none",
      logger: expect.any(Function),
    });
    expect(created[0].worker.params[0]).toEqual({
      tessedit_char_whitelist: "0123456789+()- ",
      tessedit_pageseg_mode: "7",
      preserve_interword_spaces: "1",
    });

    await engine.recognise(bytes, "email");
    expect(created[1].worker.params[0]).toEqual({
      tessedit_char_whitelist:
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-",
      tessedit_pageseg_mode: "7",
      preserve_interword_spaces: "1",
    });

    await engine.close();
    expect(created[0].worker.terminated).toBe(true);
    expect(created[1].worker.terminated).toBe(true);
  });

  it("chains calls on one kind so the worker reads one image at a time", async () => {
    const log: string[] = [];
    let count = 0;
    const factory: WorkerFactory = async () => makeFakeWorker(log, [30, 0]);
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: factory,
      prepareImage: async () => {
        count += 1;
        return { label: `img-${count}` } as unknown as Blob;
      },
    });

    const first = engine.recognise(bytes, "phone");
    const second = engine.recognise(bytes, "phone");
    await Promise.all([first, second]);

    expect(log).toEqual(["img-1", "img-2"]);
    expect(await first).toBe("img-1 text");
    expect(await second).toBe("img-2 text");
    await engine.close();
  });
});
