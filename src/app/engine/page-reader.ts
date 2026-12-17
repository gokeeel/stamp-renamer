import { OPS, PDFPageProxy } from 'pdfjs-dist';
import { findMatches, Gathered, Match, Source } from '../readers/match';
import { unwrapShcil } from '../readers/shcil-envelope';
import { StampRow } from './batch';

export type Decode = (image: ImageData, cleanup: boolean) => Promise<{ text: string; format: string }[]>;
export type PageResult = Pick<StampRow, 'number' | 'numberType' | 'system' | 'state' | 'readFrom' | 'status' | 'note' | 'fields'>;

// Cheapest first; each pass was needed by at least one real scan in the Python version.
const PASSES: [dpi: number, cleanup: boolean][] = [[300, false], [600, false], [600, true]];
const FORMAT_SOURCE: Record<string, Source> = { QRCode: 'QR', Code128: 'Code 128', Code39: 'Code 39' };

export async function render(page: PDFPageProxy, dpi: number): Promise<ImageData> {
  const viewport = page.getViewport({ scale: dpi / 72 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0; // release the bitmap now, not at garbage collection
  return img;
}

async function pageText(page: PDFPageProxy): Promise<{ text: string; ocr: boolean }> {
  const content = await page.getTextContent();
  const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('');
  if (!text.trim()) return { text: '', ocr: false };
  // Invisible text (rendering mode 3) is what scanner and phone apps add after OCR: a hint, not proof.
  const ops = await page.getOperatorList();
  const ocr = ops.fnArray.some((fn, k) => fn === OPS.setTextRenderingMode && ops.argsArray[k][0] === 3);
  return { text, ocr };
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
  const { text, ocr } = await pageText(page);
  const textMatches = text ? findMatches([{ text, from: ocr ? 'OCR text' : 'Text' }]) : [];
  if (!ocr && textMatches.length > 1) return { ...EMPTY, status: 'Check', note: `${textMatches.length} stamp numbers on one page` };
  const trusted = !ocr && textMatches.length === 1 ? textMatches[0] : null;
  if (trusted?.fields['stamp_duty']) return result(trusted, 'Renamed'); // complete from text: no rendering needed

  let codeMatches: Match[] = [], links = false;
  for (const [dpi, cleanup] of PASSES) {
    const codes = await decode(await render(page, dpi), cleanup);
    links ||= codes.some((c) => /^https?:\/\//i.test(c.text));
    codeMatches = findMatches(await codesToGathered(codes));
    if (codeMatches.length || trusted) break; // trusted text: one cheap pass to fill in fields, never the slow ones
  }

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
