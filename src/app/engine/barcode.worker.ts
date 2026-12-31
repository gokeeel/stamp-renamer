/// <reference lib="webworker" />
// Decodes barcodes off the main thread so the page stays responsive. Same engine as the Python version (zxing-cpp).
import { drawSquares, straighten } from './qr-grid';
import { readDense } from './qr-decode';
import { unwrapShcil } from '../readers/shcil-envelope';
import { blur3, sharpen, cornerSquares, darkestChannel, otsuThreshold, qrAreas, qrCorners, rgba, toGrey, upscale, UNREAD_QR, type Area, type Cleanup } from './image';
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';

prepareZXingModule({
  overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? `/zxing/${path}` : prefix + path) },
});

/** hints: QR areas that worked on earlier pages of the batch, as fractions of the image ('area' and 'decode').
 *  payloads: SHCIL QR texts read on earlier pages of the batch ('decode' only). */
export interface DecodeRequest { id: number; image: ImageData; cleanup: Cleanup; hints?: Area[]; payloads?: string[] }
/** area: where a QR was read by the 'area' pass, as fractions of the image (so later pages can look there). */
export interface DecodeReply { id: number; codes: { text: string; format: string; area?: Area }[]; error?: string }

// In the browser the reader needs a real ImageData; a plain {data, width, height} object reads as nothing.
const read = async ({ data, width, height }: ImageData) =>
  (await readBarcodes(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
    { formats: ['QRCode', 'DataMatrix', 'Code128', 'Code39'], tryHarder: true, maxNumberOfSymbols: 8 })).map((c) => ({ text: c.text, format: c.format }));

type Code = { text: string; format: string; area?: Area };
const readWith = async ({ data, width, height }: ImageData, options: Partial<ReaderOptions>) =>
  (await readBarcodes(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
    { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4, ...options })).map((c) => ({ text: c.text, format: c.format }));

/** Everything zxing locates, including codes it could not decode (returnErrors). A located Data Matrix counts only from
 *  1/3 inch (100 px at 300 dpi): e-franking imprints measure 200-290 px, while dense print that zxing mistakes for one
 *  measures under 50 px (golden run and AS_rera_2 agreement pages). */
const locate = async ({ data, width, height }: ImageData) =>
  (await readBarcodes(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
    { formats: ['QRCode', 'DataMatrix', 'Code128', 'Code39'], tryHarder: true, maxNumberOfSymbols: 8, returnErrors: true }))
    .filter((c) => {
      if (c.format !== 'DataMatrix') return true;
      const { topLeft: a, topRight: b, bottomLeft: d } = c.position;
      return Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(d.x - a.x, d.y - a.y)) >= 100;
    })
    .map((c) => ({ text: '', format: c.format }));
const found2d = (codes: Code[]) => codes.some((c) => c.format !== 'Code128'); // a Code 128 alone never ends the search

/** Grey, then black/white, of the same picture: the second read only if the first found no 2D code. */
async function greyThenBw(g: Uint8ClampedArray, w: number, h: number): Promise<Code[]> {
  const grey = await read(rgba(g, w, h));
  return found2d(grey) ? grey : [...grey, ...await read(rgba(g, w, h, otsuThreshold(g)))];
}

/**
 * A dense QR scanned at 200-250 dpi has 2-2.5 px a square: the whole-page passes miss many. Cut out just the QR (where
 * zxing located it without reading it, else where its corner squares are) and try a few enlargements and black/white
 * methods on that small piece, a few ms each. Only these won on 101 BFL scans at 200 dpi (61 read -> 81, no wrong
 * number); 4x, shifted or local thresholds and sharpening won none. Downscaling is off: it undoes the enlargement.
 */
const AREA_TRIES: [scale: number, otsu: boolean, options: Partial<ReaderOptions>][] = [
  [2, true, {}], [2, false, { binarizer: 'GlobalHistogram' }], [3, true, {}], [3, false, { binarizer: 'GlobalHistogram' }],
  [3, false, { tryDenoise: true }], [2, false, { tryDenoise: true }],
];
// Sharpen tries: for JPEG-compressed stamps whose QR modules are blurry (e.g. UP Kodak scans).
// Applied before upscale+threshold in the area pass cut loop (see below).
const SHARPEN_AMOUNTS = [1.5, 2.5];
async function area(image: ImageData, hints: Area[] = []): Promise<Code[]> {
  const { width: w, height: h } = image, g = toGrey(image);
  const all = await readBarcodes(image, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 8, returnErrors: true });
  const box = ({ topLeft, topRight, bottomLeft, bottomRight }: (typeof all)[number]['position']): Area => {
    const xs = [topLeft.x, topRight.x, bottomLeft.x, bottomRight.x], ys = [topLeft.y, topRight.y, bottomLeft.y, bottomRight.y];
    const pad = 0.15 * (Math.max(...xs) - Math.min(...xs));
    return { x0: Math.max(0, Math.round(Math.min(...xs) - pad)), y0: Math.max(0, Math.round(Math.min(...ys) - pad)),
      x1: Math.min(w, Math.round(Math.max(...xs) + pad)), y1: Math.min(h, Math.round(Math.max(...ys) + pad)) };
  };
  const share = (b: Area): Area => ({ x0: b.x0 / w, y0: b.y0 / h, x1: b.x1 / w, y1: b.y1 / h });
  // A clean scan reads here, in one go, with no page drawing at all.
  const valid = all.filter((c) => c.isValid), out: Code[] = valid.map((c) => ({ text: c.text, format: c.format, area: share(box(c.position)) }));
  if (out.some((c) => !/doqfy/i.test(c.text))) return out;
  const overlaps = (b: Area, list: Area[]) => list.some((o) => b.x0 < o.x1 && o.x0 < b.x1 && b.y0 < o.y1 && o.y0 < b.y1);
  const done = valid.map((c) => box(c.position)); // already read (DOQFY's own QR): not cut out again
  const found: Area[] = all.filter((c) => !c.isValid).map((c) => box(c.position)).filter((b) => !overlaps(b, done));
  for (const b of qrAreas(g, w, h)) if (!overlaps(b, [...found, ...done])) found.push(b);
  // Last, where the QR sat on earlier pages of this batch (same vendor, same layout), with room for the paper's drift.
  const learned = hints.map((a) => { const mx = 0.15 * (a.x1 - a.x0) * w, my = 0.15 * (a.y1 - a.y0) * h;
    return { x0: Math.max(0, Math.round(a.x0 * w - mx)), y0: Math.max(0, Math.round(a.y0 * h - my)),
      x1: Math.min(w, Math.round(a.x1 * w + mx)), y1: Math.min(h, Math.round(a.y1 * h + my)) }; }).filter((b) => !overlaps(b, done)).slice(0, 2);
  const areas = [...found.slice(0, 3), ...learned.filter((b) => !overlaps(b, found))]; // ponytail: a stamp page carries 1-2 QR codes
  const cut = ({ x0, y0, x1, y1 }: Area) => {
    const cw = x1 - x0, ch = y1 - y0, crop = new Uint8ClampedArray(cw * ch);
    for (let y = 0; y < ch; y++) crop.set(g.subarray((y0 + y) * w + x0, (y0 + y) * w + x1), y * cw);
    return { crop, cw, ch };
  };
  for (const [k, { x0, y0, x1, y1 }] of areas.entries()) {
    if (x1 - x0 < 40 || y1 - y0 < 40) continue;
    const { crop, cw, ch } = cut({ x0, y0, x1, y1 });
    for (const [s, otsu, options] of AREA_TRIES) {
      const big = upscale(crop, cw, ch, s), W = Math.round(cw * s), H = Math.round(ch * s);
      const codes = await readWith(rgba(big, W, H, otsu ? otsuThreshold(big) : -1), { tryDownscale: false, ...options });
      // Remember where it was found (not for a learned area: re-learning its widened box would grow it page by page).
      const at = k < Math.min(found.length, 3) ? share({ x0, y0, x1, y1 }) : undefined;
      if (found2d(codes)) { out.push(...codes.map((c) => ({ ...c, area: at }))); break; }
    }
    // Sharpen pass: recover JPEG-blurred QR modules (e.g. UP Kodak scans).
    if (!out.some((c) => found2d([c]))) {
      for (const amount of SHARPEN_AMOUNTS) {
        const sharpened = sharpen(crop, cw, ch, amount);
        for (const s of [2, 3] as const) {
          const big = upscale(sharpened, cw, ch, s), W = Math.round(cw * s), H = Math.round(ch * s);
          const t = otsuThreshold(big);
          const codes = await readWith(rgba(big, W, H, t), { tryDownscale: false });
          if (found2d(codes)) { out.push(...codes.map((c) => ({ ...c, area: undefined }))); break; }
        }
        if (out.some((c) => found2d([c]))) break;
      }
    }
  }
  if (out.some((c) => !/doqfy/i.test(c.text))) return out;
  // Still unread: the squares drifted off an even grid (feeder scanners stretch the paper), so zxing locates the QR wrongly
  // or samples the wrong squares. Follow the QR's own marks instead and hand zxing a clean redrawing. On a 1,002-page
  // BFL batch at 400 dpi this reads 23 of the 28 pages nothing else did. A wrong number cannot slip through: the QR's
  // own error check, then SHCIL's gzip checksum, must both pass. The learned spots are tried here even where zxing
  // "located" something, as what it located on such a page is often not the QR's real outline.
  for (const b of [...learned, ...found.slice(0, 3)]) {
    if (b.x1 - b.x0 < 80 || b.y1 - b.y0 < 80) continue;
    const { crop, cw, ch } = cut(b), t = otsuThreshold(crop);
    const corners = [t, t - 25, t + 25].flatMap((v) => cornerSquares(crop, cw, ch, v)).slice(0, 60); // blur hides a corner at one level, not all
    for (const qr of straighten({ g: crop, w: cw, h: ch }, corners)) for (const p of drawSquares(qr, otsuThreshold)) {
      const codes = await readWith(rgba(p.g, p.w, p.h), { tryDownscale: false, isPure: true });
      if (found2d(codes)) return [...out, ...codes];
    }
  }
  // Tell the page reader a QR is there but unread: a franking number beside it may not be the one wanted (Bihar).
  return found.length ? [...out, { text: '', format: UNREAD_QR }] : out;
}

const DENSE_MS = 10_000;
/** The last step for a page nothing else read: our own decoder (qr-decode.ts) on the QR cut out of the scan. */
async function dense(image: ImageData, hints: Area[] = [], payloads: string[] = []): Promise<Code[]> {
  const { width: w, height: h } = image, g = toGrey(image), until = performance.now() + DENSE_MS;
  const seen = await readBarcodes(image, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 4, returnErrors: true });
  const zxing = seen.filter((c) => !/doqfy/i.test(c.text)).map(({ position: p }): Area => {
    const xs = [p.topLeft.x, p.topRight.x, p.bottomLeft.x, p.bottomRight.x], ys = [p.topLeft.y, p.topRight.y, p.bottomLeft.y, p.bottomRight.y];
    const pad = 0.15 * (Math.max(...xs) - Math.min(...xs));
    return { x0: Math.round(Math.min(...xs) - pad), y0: Math.round(Math.min(...ys) - pad), x1: Math.round(Math.max(...xs) + pad), y1: Math.round(Math.max(...ys) + pad) };
  });
  const learned = hints.map((a): Area => { const mx = 0.15 * (a.x1 - a.x0), my = 0.15 * (a.y1 - a.y0);
    return { x0: Math.round((a.x0 - mx) * w), y0: Math.round((a.y0 - my) * h), x1: Math.round((a.x1 + mx) * w), y1: Math.round((a.y1 + my) * h) }; });
  const boxes = [...zxing, ...learned, ...qrAreas(g, w, h)]
    .map((b) => ({ x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(w, b.x1), y1: Math.min(h, b.y1) }))
    .filter((b) => b.x1 - b.x0 >= 80 && b.y1 - b.y0 >= 80)
    .filter((b, i, all) => !all.slice(0, i).some((a) => Math.abs(a.x0 - b.x0) + Math.abs(a.y0 - b.y0) + Math.abs(a.x1 - b.x1) < 24))
    .slice(0, 3);
  const cuts = boxes.map(({ x0, y0, x1, y1 }) => {
    const cw = x1 - x0, ch = y1 - y0, crop = new Uint8ClampedArray(cw * ch);
    for (let y = 0; y < ch; y++) crop.set(g.subarray((y0 + y) * w + x0, (y0 + y) * w + x1), y * cw);
    return { g: crop, w: cw, h: ch };
  });
  const text = await readDense(cuts, payloads, (t) => unwrapShcil(t).then(() => true, () => false), until);
  return text === undefined ? [] : [{ text, format: 'QRCode' }];
}

async function decode({ image, cleanup, hints, payloads }: DecodeRequest): Promise<Code[]> {
  const { width: w, height: h } = image;
  if (cleanup === 'none') return read(image);
  if (cleanup === 'area') return area(image, hints);
  if (cleanup === 'decode') return dense(image, hints, payloads);
  if (cleanup === 'look') {
    // Is anything code-like on the page? zxing's located-but-unreadable codes, or a QR's three matching corner squares;
    // both on the grey page and on its darkest colour channel (pink e-franking imprints fade in grey). One entry per sign.
    const ink = darkestChannel(image);
    const qr = Math.max(qrCorners(toGrey(image), w, h), qrCorners(ink, w, h)) >= 3 ? [{ text: '', format: 'QR corners' }] : [];
    return [...await locate(image), ...await locate(rgba(ink, w, h)), ...qr];
  }
  if (cleanup === 'ink') {
    const g = darkestChannel(image), plain = await read(rgba(g, w, h));
    if (found2d(plain)) return plain;
    const b = blur3(g, w, h);
    return [...plain, ...await read(rgba(b, w, h, otsuThreshold(b)))];
  }
  const g = toGrey(image);
  const x2 = await greyThenBw(upscale(g, w, h, 2), w * 2, h * 2);
  // ponytail: 2.5x only for small scans (<= ~250 dpi); a bigger one would need ~200 MB per page. TN e-Stamps needed it.
  if (found2d(x2) || Math.max(w, h) > 3000) return x2;
  return [...x2, ...await greyThenBw(upscale(g, w, h, 2.5), Math.round(w * 2.5), Math.round(h * 2.5))];
}

addEventListener('message', async ({ data }: MessageEvent<DecodeRequest>) => {
  try {
    postMessage({ id: data.id, codes: await decode(data) } satisfies DecodeReply);
  } catch (e) {
    postMessage({ id: data.id, codes: [], error: String(e) } satisfies DecodeReply);
  }
});
