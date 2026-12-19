/**
 * The pixels the OCR engine reads, without sharp: a nearest-neighbour x4
 * upscale, greyscale, a contrast stretch and a 3x3 median filter — the canvas
 * order the prototype measured. The median must run AFTER the upscale: on the
 * tiny live contact icons (140x28) a 3x3 median on source pixels erases the
 * thin dots and `@` strokes, while on the upscaled image it matches the
 * desktop sharp output (verified against the desktop recogniser on live cards).
 */
export const UPSCALE = 4;

export interface PreparedPixels {
  data: Uint8Array;
  width: number;
  height: number;
}

export function toGreyscale(rgba: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(Math.floor(rgba.length / 4));
  for (let i = 0; i < out.length; i += 1) {
    const offset = i * 4;
    out[i] = Math.round(
      0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2],
    );
  }
  return out;
}

export function normalise(gray: Uint8Array): Uint8Array {
  if (gray.length === 0) return gray;
  let min = 255;
  let max = 0;
  for (const value of gray) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (max === min) return gray;
  const span = max - min;
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i += 1) {
    out[i] = Math.round(((gray[i] - min) / span) * 255);
  }
  return out;
}

export function median3(gray: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  out.set(gray);
  const window = new Array<number>(9);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          window[k] = gray[(y + dy) * width + (x + dx)];
          k += 1;
        }
      }
      window.sort((a, b) => a - b);
      out[y * width + x] = window[4];
    }
  }
  return out;
}

export function upscaleNearest(
  gray: Uint8Array,
  width: number,
  height: number,
  scale: number = UPSCALE,
): PreparedPixels {
  const outWidth = width * scale;
  const outHeight = height * scale;
  const out = new Uint8Array(outWidth * outHeight);
  for (let y = 0; y < outHeight; y += 1) {
    const sourceY = Math.floor(y / scale);
    for (let x = 0; x < outWidth; x += 1) {
      out[y * outWidth + x] = gray[sourceY * width + Math.floor(x / scale)];
    }
  }
  return { data: out, width: outWidth, height: outHeight };
}

/** The whole pixel pipeline on RGBA pixels of one source-size image. */
export function preprocessPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): PreparedPixels {
  const grey = toGreyscale(rgba);
  const enlarged = upscaleNearest(grey, width, height, UPSCALE);
  const stretched = normalise(enlarged.data);
  const filtered = median3(stretched, enlarged.width, enlarged.height);
  return { data: filtered, width: enlarged.width, height: enlarged.height };
}
