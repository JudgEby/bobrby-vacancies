import { describe, expect, it } from "vitest";

import { OCR_ENGINE } from "../adapters/desktop/ocr-engine";
import {
  createWasmEngine,
  dataUrlToBytes,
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

interface WorkerPoolState {
  active: number;
  maxActive: number;
  created: number;
  log: string[];
  params: Record<string, unknown>[][];
  terminated: boolean[];
}

function newState(): WorkerPoolState {
  return { active: 0, maxActive: 0, created: 0, log: [], params: [], terminated: [] };
}

function poolWorker(state: WorkerPoolState, delayMs = 0): OcrWorkerLike {
  const index = state.created;
  state.created += 1;
  state.params.push([]);
  state.terminated.push(false);
  return {
    async setParameters(parameters) {
      state.params[index].push(parameters);
      return {};
    },
    async recognize(image) {
      state.active += 1;
      state.maxActive = Math.max(state.maxActive, state.active);
      const label = (image as { label?: string }).label ?? "image";
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      state.active -= 1;
      state.log.push(label);
      return { data: { text: `  ${label}   text  ` } };
    },
    async terminate() {
      state.terminated[index] = true;
    },
  };
}

describe("capacitor WASM OCR engine", () => {
  it("loads worker, core and raw model locally and switches the whitelist per kind", async () => {
    const state = newState();
    const created: { lang: string; oem: number; options: Record<string, unknown> }[] = [];
    const factory: WorkerFactory = async (lang, oem, options) => {
      created.push({ lang, oem, options });
      return poolWorker(state);
    };
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: factory,
      prepareImage: async () => new Uint8Array([1, 2, 3]),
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
    expect(state.params[0]).toEqual([
      { tessedit_pageseg_mode: "7", preserve_interword_spaces: "1" },
      { tessedit_char_whitelist: "0123456789+()- " },
    ]);

    await engine.recognise(bytes, "email");
    expect(state.created).toBe(1);
    expect(state.params[0][2]).toEqual({
      tessedit_char_whitelist:
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-",
    });

    await engine.close();
    expect(state.terminated).toEqual([true]);
  });

  it("runs same-kind images in parallel on the default pool of two workers", async () => {
    const state = newState();
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: async () => poolWorker(state, 120),
      prepareImage: async () => new Uint8Array([1, 2, 3]),
    });

    const results = await Promise.all([
      engine.recognise(bytes, "phone"),
      engine.recognise(bytes, "phone"),
    ]);

    expect(state.created).toBe(2);
    expect(state.maxActive).toBe(2);
    expect(results).toEqual(["image text", "image text"]);
    await engine.close();
    expect(state.terminated).toEqual([true, true]);
  });

  it("never creates more workers than the pool size", async () => {
    const state = newState();
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: async () => poolWorker(state, 10),
      prepareImage: async () => new Uint8Array([1, 2, 3]),
    });
    await Promise.all(Array.from({ length: 5 }, () => engine.recognise(bytes, "phone")));
    expect(state.created).toBe(2);
    expect(state.maxActive).toBe(2);
    await engine.close();
  });

  it("releases the worker when a recognition fails", async () => {
    let created = 0;
    let calls = 0;
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: async () => {
        created += 1;
        return {
          async setParameters() {
            return {};
          },
          async recognize() {
            calls += 1;
            if (calls === 1) throw new Error("engine glitch");
            return { data: { text: " second " } };
          },
          async terminate() {
            return {};
          },
        };
      },
      prepareImage: async () => new Uint8Array([1]),
    });
    await expect(engine.recognise(bytes, "phone")).rejects.toThrow("engine glitch");
    expect(await engine.recognise(bytes, "phone")).toBe("second");
    expect(created).toBe(1);
    await engine.close();
  });

  it("keeps the worker's kind unchanged when switching the whitelist fails", async () => {
    const seen: Record<string, unknown>[] = [];
    let failEmail = true;
    let created = 0;
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: async () => {
        created += 1;
        return {
          async setParameters(parameters) {
            seen.push(parameters);
            if (failEmail && parameters.tessedit_char_whitelist?.includes("@")) {
              throw new Error("whitelist rejected");
            }
            return {};
          },
          async recognize() {
            return { data: { text: " ok " } };
          },
          async terminate() {
            return {};
          },
        };
      },
      prepareImage: async () => new Uint8Array([1]),
    });
    await engine.recognise(bytes, "phone");
    await expect(engine.recognise(bytes, "email")).rejects.toThrow("whitelist rejected");
    failEmail = false;
    expect(await engine.recognise(bytes, "email")).toBe("ok");
    expect(created).toBe(1);
    const whitelists = seen
      .map((parameters) => parameters.tessedit_char_whitelist)
      .filter((value) => typeof value === "string");
    expect(whitelists).toEqual([
      "0123456789+()- ",
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-",
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@._-",
    ]);
    await engine.close();
  });

  it("does not poison the pool when a worker fails to start", async () => {
    const state = newState();
    let created = 0;
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: async () => {
        created += 1;
        if (created === 1) throw new Error("worker did not start");
        return poolWorker(state);
      },
      prepareImage: async () => new Uint8Array([1]),
    });
    await expect(engine.recognise(bytes, "phone")).rejects.toThrow("worker did not start");
    expect(await engine.recognise(bytes, "phone")).toBe("image text");
    expect(created).toBe(2);
    await engine.close();
  });

  it("hands a waiting job a fresh worker when the started one fails", async () => {
    const state = newState();
    let created = 0;
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workers: 1,
      workerFactory: async () => {
        created += 1;
        if (created === 1) throw new Error("worker did not start");
        return poolWorker(state);
      },
      prepareImage: async () => new Uint8Array([1]),
    });
    const first = engine.recognise(bytes, "phone");
    const second = engine.recognise(bytes, "phone");
    await expect(first).rejects.toThrow("worker did not start");
    expect(await second).toBe("image text");
    expect(created).toBe(2);
    await engine.close();
  });

  it("rejects waiting and new jobs when the engine closes", async () => {
    const state = newState();
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workers: 1,
      workerFactory: async () => poolWorker(state, 120),
      prepareImage: async () => new Uint8Array([1]),
    });
    const first = engine.recognise(bytes, "phone");
    const second = engine.recognise(bytes, "phone");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const closing = engine.close();
    await expect(second).rejects.toThrow(/closed/i);
    await expect(first).resolves.toBe("image text");
    await closing;
    await expect(engine.recognise(bytes, "phone")).rejects.toThrow(/closed/i);
  });

  it("passes the PNG bytes returned by prepareImage to the worker", async () => {
    const seen: unknown[] = [];
    const prepared = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const engine = createWasmEngine({
      assetsBaseUrl: "https://localhost/",
      workerFactory: async () => ({
        async setParameters() {
          return {};
        },
        async recognize(image) {
          seen.push(image);
          return { data: { text: " ok " } };
        },
        async terminate() {
          return {};
        },
      }),
      prepareImage: async () => prepared,
    });
    await engine.recognise(bytes, "phone");
    expect(seen).toEqual([prepared]);
    await engine.close();
  });

  it("decodes a PNG data URL into PNG file bytes", () => {
    const tinyPng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0xkAAAAASUVORK5CYII=";
    const decoded = dataUrlToBytes(`data:image/png;base64,${tinyPng}`);
    expect(Array.from(decoded.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(decoded.length).toBeGreaterThan(8);
    expect(() => dataUrlToBytes("data:text/plain;base64,aGk=")).toThrow(/could not encode/);
    expect(() => dataUrlToBytes("data:,")).toThrow(/could not encode/);
    expect(() => dataUrlToBytes("data:image/png;base64,@@@")).toThrow(/could not encode/);
  });
});
