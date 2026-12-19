/// <reference lib="webworker" />
// Decodes barcodes off the main thread so the page stays responsive. Same engine as the Python version (zxing-cpp).
import { blur3, darkestChannel, otsuThreshold, qrCorners, rgba, toGrey, upscale, type Cleanup } from './image';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

prepareZXingModule({
  overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? `/zxing/${path}` : prefix + path) },
});

export interface DecodeRequest { id: number; image: ImageData; cleanup: Cleanup }
export interface DecodeReply { id: number; codes: { text: string; format: string }[]; error?: string }

// In the browser the reader needs a real ImageData; a plain {data, width, height} object reads as nothing.
const read = async ({ data, width, height }: ImageData) =>
  (await readBarcodes(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
    { formats: ['QRCode', 'DataMatrix', 'Code128', 'Code39'], tryHarder: true, maxNumberOfSymbols: 8 })).map((c) => ({ text: c.text, format: c.format }));

type Code = { text: string; format: string };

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

async function decode({ image, cleanup }: DecodeRequest): Promise<Code[]> {
  const { width: w, height: h } = image;
  if (cleanup === 'none') return read(image);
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
