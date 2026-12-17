/// <reference lib="webworker" />
// Decodes barcodes off the main thread so the page stays responsive. Same engine as the Python version (zxing-cpp).
import { otsuThreshold, rgba, toGrey, upscale2x, type Cleanup } from './image';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

prepareZXingModule({
  overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? `/zxing/${path}` : prefix + path) },
});

export interface DecodeRequest { id: number; image: ImageData; cleanup: Cleanup }
export interface DecodeReply { id: number; codes: { text: string; format: string }[]; error?: string }

// In the browser the reader needs a real ImageData; a plain {data, width, height} object reads as nothing.
const read = async ({ data, width, height }: ImageData) =>
  (await readBarcodes(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height),
    { formats: ['QRCode', 'Code128', 'Code39'], tryHarder: true, maxNumberOfSymbols: 8 })).map((c) => ({ text: c.text, format: c.format }));

async function decode({ image, cleanup }: DecodeRequest) {
  if (cleanup === 'none') return read(image);
  let g = toGrey(image), w = image.width, h = image.height;
  if (cleanup === 'bw') return read(rgba(g, w, h, otsuThreshold(g)));
  g = upscale2x(g, w, h); w *= 2; h *= 2;
  const grey = await read(rgba(g, w, h));
  return grey.some((c) => c.format !== 'Code128') ? grey : [...grey, ...await read(rgba(g, w, h, otsuThreshold(g)))];
}

addEventListener('message', async ({ data }: MessageEvent<DecodeRequest>) => {
  try {
    postMessage({ id: data.id, codes: await decode(data) } satisfies DecodeReply);
  } catch (e) {
    postMessage({ id: data.id, codes: [], error: String(e) } satisfies DecodeReply);
  }
});
