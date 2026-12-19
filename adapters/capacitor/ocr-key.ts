/**
 * The OCR cache key of the Android engine. A cache row is scoped by this
 * string: the `wasm` mark keeps phone results apart from the desktop
 * `sharp`+Node-worker results, so the two engines never mix in one cache.
 */
export const OCR_ENGINE_WASM =
  "tesseract.js@7.0.0+4.0.0_best_int+wasm-x4-nearest-grey-normalise-median3-psm7";
