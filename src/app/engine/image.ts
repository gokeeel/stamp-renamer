// Clean-up for poor scans: greyscale, 2x bicubic, Otsu black/white (any blur is done by the canvas).

export function toGrey(img: ImageData): Uint8ClampedArray {
  const d = img.data, g = new Uint8ClampedArray(img.width * img.height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 306 + d[i + 1] * 601 + d[i + 2] * 117 + 512) >> 10;
  return g;
}

/** Otsu's threshold: the grey level that best separates ink from paper. */
export function otsuThreshold(g: Uint8ClampedArray): number {
  const hist = new Array(256).fill(0);
  for (const v of g) hist[v]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    const wF = g.length - wB;
    if (!wB || !wF) continue;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > bestVar) { bestVar = v; best = t; }
  }
  return best;
}

/** 'up2' = 2x bicubic, read as grey, then (if no QR yet) as Otsu black/white: one upscale serves both. */
export type Cleanup = 'none' | 'bw' | 'up2';

/** A grey image as RGBA ImageData; with a threshold, pure black/white. */
export function rgba(g: Uint8ClampedArray, width: number, height: number, threshold = -1): ImageData {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let j = 0; j < g.length; j++) {
    const v = threshold < 0 ? g[j] : g[j] > threshold ? 255 : 0;
    out[j * 4] = out[j * 4 + 1] = out[j * 4 + 2] = v;
    out[j * 4 + 3] = 255;
  }
  return { width, height, data: out, colorSpace: 'srgb' } as ImageData;
}

/** 2x bicubic upscale of a grey image, the same as OpenCV's INTER_CUBIC (a = -0.75), which the Python
 *  version used. The browser's own canvas scaling blurs differently and lost QR codes Python read. */
export function upscale2x(g: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  // At exactly 2x every output pixel sits 0.25 or 0.75 between source pixels, so two weight sets suffice.
  const k = (x: number) => (x = Math.abs(x), x <= 1 ? 1.25 * x ** 3 - 2.25 * x ** 2 + 1 : -0.75 * (x ** 3 - 5 * x ** 2 + 8 * x - 4));
  const wts = (t: number) => [k(1 + t), k(t), k(1 - t), k(2 - t)];
  const W = [wts(0.75), wts(0.25)]; // even output: floor = k - 1, t = 0.75; odd: floor = k, t = 0.25
  const clamp = (v: number, n: number) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  const tap = (o: number) => (o >> 1) - 1 + (o & 1); // source index of the first of 4 taps, minus 1
  const rows = new Float32Array(w * 2 * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 2; x++) {
    const f = tap(x), c = W[x & 1]; let s = 0;
    for (let i = 0; i < 4; i++) s += c[i] * g[y * w + clamp(f + i - 1, w)];
    rows[y * w * 2 + x] = s;
  }
  const out = new Uint8ClampedArray(w * 2 * h * 2);
  for (let y = 0; y < h * 2; y++) {
    const f = tap(y), c = W[y & 1];
    for (let x = 0; x < w * 2; x++) {
      let s = 0;
      for (let i = 0; i < 4; i++) s += c[i] * rows[clamp(f + i - 1, h) * w * 2 + x];
      out[y * w * 2 + x] = Math.round(s); // Uint8ClampedArray saturates to 0..255
    }
  }
  return out;
}
