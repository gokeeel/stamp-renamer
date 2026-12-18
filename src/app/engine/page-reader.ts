import type { Cleanup } from './image';
import { OPS, PDFPageProxy } from 'pdfjs-dist';
import { findMatches, Gathered, Match, Source } from '../readers/match';
import { unwrapShcil } from '../readers/shcil-envelope';
import { StampRow } from './batch';

export type Decode = (image: ImageData, cleanup: Cleanup) => Promise<{ text: string; format: string }[]>;
export type PageResult = Pick<StampRow, 'number' | 'numberType' | 'system' | 'state' | 'readFrom' | 'status' | 'note' | 'fields'>;

type Ops = Awaited<ReturnType<PDFPageProxy['getOperatorList']>>;
interface PdfImage { width: number; height: number; bitmap?: ImageBitmap; data?: Uint8ClampedArray; kind?: number }
const FORMAT_SOURCE: Record<string, Source> = { QRCode: 'QR', Code128: 'Code 128', Code39: 'Code 39' };

export async function render(page: PDFPageProxy, dpi: number, blur = false): Promise<ImageData> {
  const viewport = page.getViewport({ scale: dpi / 72 });
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.floor(viewport.width), height: Math.floor(viewport.height) });
  // 'print' draws in one go; 'display' draws a slice per animation frame, which browsers pause in hidden tabs (the batch stalls).
  await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport, intent: 'print' }).promise;
  return pixels(canvas, canvas.width, canvas.height, blur);
}

/** Copy a source onto a w x h canvas (optionally blurred: joins speckled QR dots) and read its pixels. */
function pixels(src: CanvasImageSource, w: number, h: number, blur: boolean): ImageData {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  if (blur) ctx.filter = 'blur(1px)';
  ctx.drawImage(src, 0, 0, w, h);
  const out = ctx.getImageData(0, 0, w, h);
  canvas.width = canvas.height = 0; // release the bitmap now, not at garbage collection
  if (src instanceof HTMLCanvasElement) src.width = src.height = 0;
  return out;
}

async function pageText(page: PDFPageProxy, ops: Ops): Promise<{ text: string; ocr: boolean }> {
  const content = await page.getTextContent();
  const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('');
  // Invisible text (rendering mode 3) is what scanner and phone apps add after OCR: a hint, not proof.
  const ocr = ops.fnArray.some((fn, k) => fn === OPS.setTextRenderingMode && ops.argsArray[k][0] === 3);
  return { text: text.trim() ? text : '', ocr };
}

/** The scan's own pixels, as stored in the PDF. Avoids the renderer's resampling. */
async function embeddedImages(page: PDFPageProxy, ops: Ops): Promise<ImageData[]> {
  const ids = ops.fnArray.flatMap((fn, k) => (fn === OPS.paintImageXObject ? [ops.argsArray[k][0] as string] : []));
  const imgs: PdfImage[] = [];
  for (const id of new Set(ids)) {
    const store = id.startsWith('g_') ? page.commonObjs : page.objs;
    const img = await new Promise<PdfImage | null>((ok) => { try { store.get(id, ok); } catch { ok(null); } });
    if (img && Math.min(img.width, img.height) >= 300) imgs.push(img); // scans only: skip logos and seals
  }
  return imgs.sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 2).map((img) => {
    let src: CanvasImageSource | undefined = img.bitmap;
    if (!src && img.data) {
      src = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      src.getContext('2d')!.putImageData(toRgba(img), 0, 0);
    }
    return pixels(src!, img.width, img.height, false);
  });
}

/** pdf.js raw image kinds: 1 = 1-bit grey (packed rows), 2 = RGB, 3 = RGBA. */
function toRgba({ width: w, height: h, data, kind }: PdfImage): ImageData {
  const out = new ImageData(w, h), d = data!;
  if (kind === 3) out.data.set(d.subarray(0, w * h * 4));
  else for (let y = 0, j = 0; y < h; y++) for (let x = 0; x < w; x++, j += 4) {
    const v = kind === 2 ? -1 : (d[y * Math.ceil(w / 8) + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
    const i = (y * w + x) * 3;
    out.data[j] = v < 0 ? d[i] : v; out.data[j + 1] = v < 0 ? d[i + 1] : v; out.data[j + 2] = v < 0 ? d[i + 2] : v; out.data[j + 3] = 255;
  }
  return out;
}

async function codesToGathered(codes: { text: string; format: string }[]): Promise<Gathered[]> {
  const out: Gathered[] = [];
  for (const c of codes) {
    const from = FORMAT_SOURCE[c.format] ?? 'QR';
    if (c.text.startsWith('ES01')) {
      try { out.push({ text: '', from, fields: await unwrapShcil(c.text) }); } catch { /* corrupt SHCIL QR: ignore */ }
    } else out.push({ text: c.text, from });
  }
  return out;
}

function result(m: Match, status: PageResult['status'], note = ''): PageResult {
  return { number: m.number, numberType: m.numberType, system: m.system, state: m.state, readFrom: m.from, status, note, fields: m.fields };
}

const EMPTY: PageResult = { number: '', numberType: '', system: '', state: '', readFrom: '', status: 'No stamp found', note: '', fields: {} };

/** One page -> its stamp number. Text layer first; codes when there is no trusted text or fields are missing. */
export async function readPage(page: PDFPageProxy, decode: Decode): Promise<PageResult> {
  const ops = await page.getOperatorList({ intent: 'print' }); // same intent as render(): pdf.js parses the page once
  const { text, ocr } = await pageText(page, ops);
  const textMatches = text ? findMatches([{ text, from: ocr ? 'OCR text' : 'Text' }]) : [];
  if (!ocr && textMatches.length > 1) return { ...EMPTY, status: 'Check', note: `${textMatches.length} stamp numbers on one page` };
  const trusted = !ocr && textMatches.length === 1 ? textMatches[0] : null;
  if (trusted?.fields['stamp_duty']) return result(trusted, 'Renamed'); // complete from text: no rendering needed

  // Before any render(): once a 'print' render finishes, pdf.js frees the page's images and would never hand them over.
  const scans = await embeddedImages(page, ops);

  // Cheapest first, the same order as the Python version; each pass rescued at least one real scan.
  // The embedded pass reads the scan's own pixels (2x bicubic, read as grey and Otsu black/white): pdf.js's page rendering
  // resamples differently from pdfium and lost QR codes that the scan itself still holds.
  const passes: (() => Promise<{ text: string; format: string }[]>)[] = [
    async () => decode(await render(page, 300), 'none'),
    // Up to 300 dpi (4300 px covers legal-size stamp paper) the scan is enlarged 2x; a 600 dpi scan is big enough as it is.
    async () => (await Promise.all(scans.map((i) => decode(i, Math.max(i.width, i.height) <= 4300 ? 'up2' : 'none')))).flat(),
    async () => decode(await render(page, 600), 'none'),
    async () => decode(await render(page, 600, true), 'bw'), // blur + b/w joins speckled dots
  ];
  let codeMatches: Match[] = [], fallback: Match[] = [], links = false;
  for (const pass of passes) {
    const codes = await pass();
    links ||= codes.some((c) => /^https?:\/\//i.test(c.text));
    const found = findMatches(await codesToGathered(codes));
    if (found.some((m) => m.from !== 'Code 128')) { codeMatches = found.filter((m) => m.from !== 'Code 128'); break; }
    if (!fallback.length) fallback = found;
    if (trusted) break; // trusted text: one cheap pass to fill in fields, never the slow ones
  }
  if (!codeMatches.length) codeMatches = fallback;

  if (codeMatches.length > 1) return { ...EMPTY, status: 'Check', note: `${codeMatches.length} stamp numbers on one page` };
  const code = codeMatches[0];
  if (trusted) {
    if (code && code.number !== trusted.number) return { ...result(code, 'Check'), note: `Text says ${trusted.number}, code says ${code.number}` };
    return result({ ...trusted, fields: { ...code?.fields, ...trusted.fields } }, 'Renamed');
  }
  if (code) {
    const ocrNo = textMatches.find((m) => m.number !== code.number);
    const partial = code.from === 'Code 128' ? 'Only the certificate number (barcode); other fields missing' : '';
    return result(code, partial ? 'Check' : 'Renamed', [partial, ocrNo ? `OCR text said ${ocrNo.number}; code used` : ''].filter(Boolean).join('. '));
  }
  if (textMatches.length === 1) return result(textMatches[0], 'Check', 'Read from the scan app\'s OCR text only; check against the paper');
  return { ...EMPTY, note: links ? 'QR holds only a web link (e.g. Haryana / MP SAMPADA); no number inside' : '' };
}

