/// <reference lib="webworker" />
// Decodes barcodes off the main thread so the page stays responsive. Same engine as the Python version (zxing-cpp).
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { toBlackWhite } from './image';

prepareZXingModule({
  overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? `/zxing/${path}` : prefix + path) },
});

export interface DecodeRequest { id: number; image: ImageData; cleanup: boolean }
export interface DecodeReply { id: number; codes: { text: string; format: string }[]; error?: string }

addEventListener('message', async ({ data }: MessageEvent<DecodeRequest>) => {
  try {
    const image = data.cleanup ? toBlackWhite(data.image) : data.image;
    const found = await readBarcodes(image, { formats: ['QRCode', 'Code128', 'Code39'], tryHarder: true, maxNumberOfSymbols: 8 });
    postMessage({ id: data.id, codes: found.map((c) => ({ text: c.text, format: c.format })) } satisfies DecodeReply);
  } catch (e) {
    postMessage({ id: data.id, codes: [], error: String(e) } satisfies DecodeReply);
  }
});
