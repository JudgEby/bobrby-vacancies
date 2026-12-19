/**
 * The OCR cache key of the Android engine. A cache row is scoped by this
 * string: the `wasm` mark keeps phone results apart from the desktop
 * `sharp`+Node-worker results, and the suffix names the phone pipeline in its
 * real order (x4 upscale, greyscale, contrast stretch, 3x3 median, PSM 7), so
 * a result produced by a different order is never reused from the cache.
 */
export const OCR_ENGINE_WASM =
  "tesseract.js@7.0.0+4.0.0_best_int+wasm-x4-grey-normalise-median3-psm7";
