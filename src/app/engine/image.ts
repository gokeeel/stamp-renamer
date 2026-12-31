// Clean-up for poor scans: greyscale, bicubic upscale, darkest channel, blur, Otsu black/white.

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

/** 'up2' = 2x bicubic, read as grey, then (if no 2D code yet) as Otsu black/white; small scans also get 2.5x.
 *  'ink' = darkest channel (coloured imprints), then blurred Otsu black/white.
 *  'look' = no reading: signs that a code is there at all (see barcode.worker.ts).
 *  'area' = the QR's own area cut out, enlarged 2-3x and read with several black/white methods. */
/** Format name the 'area' pass gives a QR it located but could not read. */
export const UNREAD_QR = 'Unread QR';
export type Cleanup = 'none' | 'up2' | 'ink' | 'look' | 'area' | 'decode';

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

/** Bicubic upscale of a grey image, the same as OpenCV's INTER_CUBIC (a = -0.75), which the Python version
 *  used. The browser's own canvas scaling blurs differently and lost QR codes Python read. */
export function upscale(g: Uint8ClampedArray, w: number, h: number, scale: number): Uint8ClampedArray {
  const W = Math.round(w * scale), H = Math.round(h * scale);
  const k = (x: number) => (x = Math.abs(x), x <= 1 ? 1.25 * x ** 3 - 2.25 * x ** 2 + 1 : -0.75 * (x ** 3 - 5 * x ** 2 + 8 * x - 4));
  // Per output position along one axis: the 4 source taps (clamped at the edges) and their weights.
  const axis = (out: number, n: number) => Array.from({ length: out }, (_, o) => {
    const f = (o + 0.5) / scale - 0.5, s0 = Math.floor(f), t = f - s0;
    return { i: [-1, 0, 1, 2].map((d) => Math.min(n - 1, Math.max(0, s0 + d))), c: [k(1 + t), k(t), k(1 - t), k(2 - t)] };
  });
  const ax = axis(W, w), ay = axis(H, h);
  const rows = new Float32Array(W * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) {
    const { i, c } = ax[x], r = y * w;
    rows[y * W + x] = c[0] * g[r + i[0]] + c[1] * g[r + i[1]] + c[2] * g[r + i[2]] + c[3] * g[r + i[3]];
  }
  const out = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) {
    const { i, c } = ay[y];
    for (let x = 0; x < W; x++)
      out[y * W + x] = Math.round(c[0] * rows[i[0] * W + x] + c[1] * rows[i[1] * W + x] + c[2] * rows[i[2] * W + x] + c[3] * rows[i[3] * W + x]);
  }
  return out;
}

/** The darkest of R, G, B per pixel. Coloured ink (the pink e-franking imprint) turns dark; white paper stays white. */
export function darkestChannel(img: ImageData): Uint8ClampedArray {
  const d = img.data, g = new Uint8ClampedArray(img.width * img.height);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = Math.min(d[i], d[i + 1], d[i + 2]);
  return g;
}

/** 3x3 Gaussian (1-2-1) blur: joins speckled dots before black/white. */
export function blur3(g: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const t = new Uint16Array(g.length), out = new Uint8ClampedArray(g.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const r = y * w;
    t[r + x] = g[r + Math.max(0, x - 1)] + 2 * g[r + x] + g[r + Math.min(w - 1, x + 1)];
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    out[y * w + x] = (t[Math.max(0, y - 1) * w + x] + 2 * t[y * w + x] + t[Math.min(h - 1, y + 1) * w + x] + 8) >> 4;
  return out;
}

/**
 * Unsharp mask: sharpen a grey image to recover detail lost to JPEG compression.
 * amount: how strong (1 = moderate, 2 = strong). Clamps to 0-255.
 */
export function sharpen(g: Uint8ClampedArray, w: number, h: number, amount = 1.5): Uint8ClampedArray {
  const blurred = blur3(g, w, h), out = new Uint8ClampedArray(g.length);
  for (let i = 0; i < g.length; i++) out[i] = Math.max(0, Math.min(255, g[i] + amount * (g[i] - blurred[i])));
  return out;
}

/**
 * QR corner squares (finder patterns) on a grey page: dark-light-dark-light-dark runs in the ratio 1:1:3:1:1 along a
 * row, confirmed down the column through their middle. Returns the largest set of matching ones: same module size
 * (within 0.6-1.6x) and 10-200 modules apart, as a QR's three corners are. A lone match is a letter or an ink blot.
 * One pass over every second row (~30 ms a page): used only to decide whether a page is worth the slow reading steps.
 */
export function qrCorners(g: Uint8ClampedArray, w: number, h: number): number {
  const seen = cornerSquares(g, w, h);
  // ponytail: O(n^2) over the corner squares found; a page has a few dozen at most (a dense photo a few hundred).
  let best = 0;
  for (const a of seen) {
    const partners = seen.filter((b) => b !== a && b.m / a.m > 0.6 && b.m / a.m < 1.6
      && Math.hypot(b.x - a.x, b.y - a.y) >= 10 * a.m && Math.hypot(b.x - a.x, b.y - a.y) <= 200 * a.m).length;
    best = Math.max(best, partners + 1);
  }
  return best;
}

export interface Area { x0: number; y0: number; x1: number; y1: number }

/**
 * Where QR codes probably are, from their corner squares: three of the same size, two the same distance from the third
 * and at a right angle to it (a QR's top-left, top-right and bottom-left corners). Each area is the square they span,
 * plus the half corner square outside the centres and 15% room. For cutting out a QR that zxing cannot even locate.
 */
export function qrAreas(g: Uint8ClampedArray, w: number, h: number): Area[] {
  const seen = cornerSquares(g, w, h), out: Area[] = [];
  const near = (p: { m: number }, q: { m: number }) => q.m / p.m > 0.6 && q.m / p.m < 1.6;
  for (const a of seen) for (const [j, b] of seen.entries()) for (const c of seen.slice(j + 1)) {
    if (a === b || a === c || !near(a, b) || !near(a, c)) continue;
    const ab = Math.hypot(b.x - a.x, b.y - a.y), ac = Math.hypot(c.x - a.x, c.y - a.y);
    const cos = ((b.x - a.x) * (c.x - a.x) + (b.y - a.y) * (c.y - a.y)) / (ab * ac);
    if (ab < 10 * a.m || ab > 200 * a.m || ab / ac < 0.8 || ab / ac > 1.25 || Math.abs(cos) > 0.2) continue;
    const xs = [a.x, b.x, c.x, b.x + c.x - a.x], ys = [a.y, b.y, c.y, b.y + c.y - a.y], pad = 4 * a.m + 0.15 * ab;
    const box = { x0: Math.max(0, Math.round(Math.min(...xs) - pad)), y0: Math.max(0, Math.round(Math.min(...ys) - pad)),
      x1: Math.min(w, Math.round(Math.max(...xs) + pad)), y1: Math.min(h, Math.round(Math.max(...ys) + pad)) };
    if (!out.some((o) => box.x0 < o.x1 && o.x0 < box.x1 && box.y0 < o.y1 && o.y0 < box.y1)) out.push(box);
  }
  return out;
}

/** Every 1:1:3:1:1 match on the page (along a row, confirmed down its column): centre and module size. */
export function cornerSquares(g: Uint8ClampedArray, w: number, h: number, t = otsuThreshold(g)): { x: number; y: number; m: number }[] {
  const dark = (x: number, y: number) => g[y * w + x] <= t;
  // Module size if the five runs fit 1:1:3:1:1 (each within half a module, as zxing allows), else 0.
  const fits = (r: number[]) => {
    const m = r.reduce((a, b) => a + b, 0) / 7, v = m / 2;
    return m >= 1 && Math.abs(r[0] - m) < v && Math.abs(r[1] - m) < v && Math.abs(r[2] - 3 * m) < 3 * v
      && Math.abs(r[3] - m) < v && Math.abs(r[4] - m) < v ? m : 0;
  };
  // The same five runs, counted up and down the column x from a point y inside the centre block.
  const column = (x: number, y: number, limit: number) => {
    const c = [0, 0, 0, 0, 0];
    let k = y;
    for (const [i, want] of [[2, true], [1, false], [0, true]] as const) while (k >= 0 && dark(x, k) === want && c[i] < limit) { c[i]++; k--; }
    k = y + 1;
    for (const [i, want] of [[2, true], [3, false], [4, true]] as const) while (k < h && dark(x, k) === want && c[i] < 2 * limit) { c[i]++; k++; }
    return fits(c);
  };
  const seen: { x: number; y: number; m: number }[] = [];
  for (let y = 0; y < h; y += 2) {
    const runs: number[] = [];
    let colour = dark(0, y), len = 0;
    for (let x = 0; x <= w; x++) {
      const d = x < w ? dark(x, y) : !colour;
      if (d === colour) { len++; continue; }
      runs.push(len);
      if (colour && runs.length >= 5) { // a dark run just ended, so the last five runs are dark-light-dark-light-dark
        const r = runs.slice(-5), m = fits(r);
        const cx = x - r[4] - r[3] - Math.ceil(r[2] / 2);
        if (m && column(cx, y, Math.ceil(4 * m)) && !seen.some((s) => Math.abs(s.x - cx) < 4 * m && Math.abs(s.y - y) < 4 * m)) seen.push({ x: cx, y, m });
      }
      colour = d;
      len = 1;
    }
  }
  return seen;
}
