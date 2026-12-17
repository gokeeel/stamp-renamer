// Clean-up for poor scans: greyscale -> light blur -> Otsu black/white. Joins speckled QR dots back together.

export function toGrey(img: ImageData): Uint8ClampedArray {
  const d = img.data, g = new Uint8ClampedArray(img.width * img.height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 306 + d[i + 1] * 601 + d[i + 2] * 117 + 512) >> 10;
  return g;
}

/** 3x3 box blur (the Python version used a 5x5 Gaussian; a box blur does the same job here). */
export function boxBlur(g: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(g.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += g[yy * w + xx]; n++; }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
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

export function toBlackWhite(img: ImageData): ImageData {
  const g = boxBlur(toGrey(img), img.width, img.height), t = otsuThreshold(g);
  const out = new Uint8ClampedArray(img.width * img.height * 4);
  for (let j = 0; j < g.length; j++) {
    const v = g[j] > t ? 255 : 0;
    out[j * 4] = out[j * 4 + 1] = out[j * 4 + 2] = v;
    out[j * 4 + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out, colorSpace: 'srgb' } as ImageData;
}
