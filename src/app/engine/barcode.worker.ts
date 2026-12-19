/// <reference lib="webworker" />
// Decodes barcodes off the main thread so the page stays responsive. Same engine as the Python version (zxing-cpp).
import { blur3, darkestChannel, finderPatterns, otsuThreshold, rgba, toGrey, upscale, type Cleanup } from './image';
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

/** Everything zxing locates, including codes it could not decode (returnErrors). */
const locate = async ({ data, width, height }: ImageData) =>
  (await readBarcodes(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
    { formats: ['QRCode', 'DataMatrix', 'Code128', 'Code39'], tryHarder: true, maxNumberOfSymbols: 8, returnErrors: true }))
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
    // Is anything code-like on the page? zxing's located-but-unreadable codes, or QR corner squares; both on the
    // grey page and on its darkest colour channel (pink e-franking imprints fade in grey). One entry per sign.
    const ink = darkestChannel(image);
    const corners = finderPatterns(toGrey(image), w, h) + finderPatterns(ink, w, h);
    return [...await locate(image), ...await locate(rgba(ink, w, h)), ...Array.from({ length: corners }, () => ({ text: '', format: 'finder' }))];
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
