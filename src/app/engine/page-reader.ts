import { rgba, toGrey, UNREAD_QR, type Area, type Cleanup } from './image';
import { getDocument, OPS, PDFPageProxy, PDFWorker } from 'pdfjs-dist';
import { findMatches, Gathered, Match, Source } from '../readers/match';
import { unwrapShcil } from '../readers/shcil-envelope';
import { StampRow, StampType, Why, WHY } from './batch';
import { LoadedDecoders } from './pdf-reader';
import { SERIAL_SYSTEM } from './serial';
import type { ReadSerial } from './serial-reader';

export type Decode = (image: ImageData, cleanup: Cleanup, hints?: Area[], payloads?: string[]) => Promise<{ text: string; format: string; area?: Area }[]>;

/**
 * Where QR codes were read on earlier pages of this batch, as fractions of the scan's size. A vendor's stamps share one
 * layout, so a page whose QR cannot be located is cut out there too. Kept per run; the two most recent spots are tried.
 */
export class QrSpots {
  private spots: Area[] = [];
  add(a: Area): void {
    this.spots = [a, ...this.spots.filter((s) => !(a.x0 < s.x1 && s.x0 < a.x1 && a.y0 < s.y1 && s.y0 < a.y1))].slice(0, 4);
  }
  get(): Area[] { return this.spots.slice(0, 2); }

  /** The last few SHCIL QR texts read in this batch: what they share, the decoder need not repair on a damaged one.
   *  They hold party names, so they stay in memory for the run only. */
  private texts: string[] = [];
  learn(text: string): void { if (text.startsWith('ES01')) this.texts = [text, ...this.texts.filter((t) => t !== text)].slice(0, 6); }
  payloads(): string[] { return this.texts; }
}
/** Fetches a Haryana e-GRAS QR link (through our relay) and returns the soft copy's text. */
export type Portal = (link: string) => Promise<string>;
const EGRAS = /^https?:\/\/egrashry\.nic\.in\//i;
/** DOQFY's own QR (a link that repeats the certificate number) is never a source: the issuer's code is. */
const DOQFY = /doqfy\.in/i;
/** A Code 128 certificate barcode or an e-franking Data Matrix names a page only when no e-Stamp code is found:
 *  Bihar stamp paper carries a franking imprint next to its e-Stamp QR, and the certificate number is the one wanted. */
const strong = (m: Match) => m.from !== 'Code 128' && m.from !== 'Data Matrix';
export type PageResult = Pick<StampRow, 'number' | 'numberType' | 'system' | 'state' | 'readFrom' | 'status' | 'note' | 'fields' | 'cause' | 'why'>;

type Ops = Awaited<ReturnType<PDFPageProxy['getOperatorList']>>;
interface PdfImage { width: number; height: number; bitmap?: ImageBitmap; data?: Uint8ClampedArray; kind?: number }
const FORMAT_SOURCE: Record<string, Source> = { QRCode: 'QR', DataMatrix: 'Data Matrix', Code128: 'Code 128', Code39: 'Code 39' };

/** Opens a PDF. wasmUrl: pdf.js decodes JPEG 2000 (JPXDecode) and JBIG2 scans with these decoders; without them
 *  such a page draws blank, for the preview and for reading the QR alike (scan apps often save JPEG 2000). */
export const openPdf = (data: Uint8Array, worker?: PDFWorker) => getDocument({ data, worker, wasmUrl: '/pdfjs/wasm/', useWorkerFetch: false, BinaryDataFactory: LoadedDecoders });

export async function render(page: PDFPageProxy, dpi: number): Promise<ImageData> {
  const viewport = page.getViewport({ scale: dpi / 72 });
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.floor(viewport.width), height: Math.floor(viewport.height) });
  const canvasContext = canvas.getContext('2d')!;
  // 'print' draws in one go; 'display' draws a slice per animation frame, which browsers pause in hidden tabs (the batch stalls).
  await page.render({ canvas, canvasContext, viewport, intent: 'print' }).promise;
  const out = canvasContext.getImageData(0, 0, canvas.width, canvas.height); // read in place: no second full-page canvas
  canvas.width = canvas.height = 0; // release the bitmap now, not at garbage collection
  return out;
}

/** Copy a source onto a w x h canvas and read its pixels. */
function pixels(src: CanvasImageSource, w: number, h: number): ImageData {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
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
    return pixels(src!, img.width, img.height);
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
/** Which reading step found the page's number (empty: none did) and how long each step that ran took, in ms. */
export interface PageTrace { readBy: string; steps: [step: string, ms: number][] }

export async function readPage(page: PDFPageProxy, decode: Decode, portal?: Portal, trace?: (t: PageTrace) => void, spots?: QrSpots, type: StampType = 'auto', readSerial?: ReadSerial): Promise<PageResult> {
  const ops = await page.getOperatorList({ intent: 'print' }); // same intent as render(): pdf.js parses the page once
  const { text, ocr } = await pageText(page, ops);
  const textMatches = text ? findMatches([{ text, from: ocr ? 'OCR text' : 'Text' }]) : [];
  if (!ocr && textMatches.length > 1) return { ...EMPTY, status: 'Check', note: `${textMatches.length} stamp numbers on one page` };
  const trusted = !ocr && textMatches.length === 1 ? textMatches[0] : null;
  if (trusted?.fields['stamp_duty']) { trace?.({ readBy: 'text layer', steps: [] }); return result(trusted, 'Renamed'); } // complete from text: no rendering needed

  // Before any render(): once a 'print' render finishes, pdf.js frees the page's images and would never hand them over.
  const scans = await embeddedImages(page, ops);
  const scanCopies = scans.map((i) => new ImageData(new Uint8ClampedArray(i.data), i.width, i.height)); // pass 2 hands the originals away
  // For the decoder, last of all: a grey copy, a quarter of the memory of another full one.
  const last = scans[0] && { g: toGrey(scans[0]), w: scans[0].width, h: scans[0].height };
  // The page drawn at 300 dpi once, for the first read, the quick check and the darkest-colour pass (it used to be drawn
  // for each). Each use gets a copy, as decode() hands its image over to the worker; the drawing is freed with the page.
  let drawn300: Promise<ImageData> | undefined;
  const at300 = async () => { const d = await (drawn300 ??= render(page, 300)); return new ImageData(new Uint8ClampedArray(d.data), d.width, d.height); };

  const steps: [string, number][] = [];
  // Traditional paper: only a printed number, no code. Always Check, as print has no error check of its own like a QR has.
  let serialNote = '';
  const printed = async (): Promise<PageResult | null> => {
    if (!readSerial) return null;
    const started = performance.now();
    try {
      const number = await readSerial(await at300());
      return number ? { ...EMPTY, number, numberType: 'Serial No.', system: SERIAL_SYSTEM, readFrom: 'Printed number', status: 'Check', note: 'Read from the printed number; compare it with the paper' } : null;
    } catch (e) { serialNote = `The printed-number reader failed: ${(e as Error)?.message ?? e}`; return null; }
    finally { steps.push(['printed number', Math.round(performance.now() - started)]); }
  };
  if (type === 'traditional' && !textMatches.length) {
    const serial = await printed();
    if (serial) { trace?.({ readBy: 'printed number', steps }); return serial; }
  }

  // Each pass rescued at least one real scan on the golden run. A scanned page starts with its QR area: read off the
  // scan's own pixels, a clean QR in one go and a dense 200-250 dpi one cut out and enlarged (~0.2-0.4 s), with no page
  // drawing; drawing a scan at 300 dpi adds no detail. Then the 300 dpi read (all a page without a scan gets first), after
  // which the quick check stops pages without a code in about 1 s. The scan passes read the scan's own pixels: pdf.js's
  // page rendering resamples differently from pdfium and lost QR codes that the scan itself still holds.
  const qrArea: [string, () => Promise<{ text: string; format: string; area?: Area }[]>] =
    // (A copy goes to the worker: the scan itself is still needed by the 2x pass.)
    ['QR area', async () => (await Promise.all(scans.map((i) => decode(new ImageData(new Uint8ClampedArray(i.data), i.width, i.height), 'area', spots?.get())))).flat()];
  // A whole-page scan of 250 dpi or less (the scan has the page's shape): the 600 dpi pass only re-reads the same
  // pixels, enlarged 3x. On 101 BFL scans at 200 dpi it read none of the 21 pages that reached it (about 30 s), so such
  // pages skip it. The darkest-colour pass stays: it reads 8 of 10 Telangana e-stamps (coloured Data Matrix) at this dpi.
  const view = page.getViewport({ scale: 1 }), big = scans[0];
  const sameShape = big && Math.abs(big.width / big.height - view.width / view.height) < 0.1 * (view.width / view.height);
  const lowDpi = !!sameShape && (big.width / view.width) * 72 <= 250;
  const passes: [name: string, run: () => Promise<{ text: string; format: string; area?: Area }[]>][] = [
    ...(scans.length ? [qrArea] : []),
    ['300 dpi', async () => decode(await at300(), 'none')],
    // Up to 300 dpi (4300 px covers legal-size stamp paper) the scan is enlarged 2x; a 600 dpi scan is big enough as it is.
    ['scan 2x', async () => (await Promise.all(scans.map((i) => decode(i, Math.max(i.width, i.height) <= 4300 ? 'up2' : 'none')))).flat()],
    // Coloured imprints (pink e-franking): the darkest channel turns the ink dark; the 300 dpi page, then the scan itself.
    // With Telangana chosen, the stored scan is tried alone first and the page is drawn only if that found no franking mark.
    ['darkest colour', async () => {
      const scan = async () => (await Promise.all(scanCopies.map((i) => decode(i, 'ink')))).flat(), drawn = async () => decode(await at300(), 'ink');
      if (type !== 'telangana') return [...await drawn(), ...await scan()];
      const first = await scan();
      return first.some((c) => c.format === 'DataMatrix') ? first : [...first, ...await drawn()];
    }],
    ['600 dpi', async () => decode(await render(page, 600), 'none')],
    // A 600 dpi blur + black/white step used to follow. On the 751-page golden run it found 0 of 472 numbers while
    // holding the most memory (a 600 dpi page plus two copies) on every page without a stamp, so it was removed.
    // Nothing else read it: our own decoder (qr-decode.ts) on the scan, helped by what this batch's stamps share.
    ...(last ? [['decoder', async () => decode(rgba(last.g, last.w, last.h), 'decode', spots?.get(), spots?.payloads())] as (typeof qrArea)] : []),
  ].filter(([name]) => !lowDpi || name !== '600 dpi') as typeof passes;
  // Telangana e-franking is a coloured Data Matrix with no QR: the darkest-colour step reads 8 of the 10 samples, so it
  // goes right after the QR area (which stays first, so that a page with an unread QR is never named by its franking mark).
  if (type === 'telangana') passes.splice(scans.length ? 1 : 0, 0, ...passes.splice(passes.findIndex(([name]) => name === 'darkest colour'), 1));
  let codeMatches: Match[] = [], fallback: Match[] = [], links = false, portalNote = '', quick = false, unreadQr = false, anyCode = false, sticker = false;
  let readBy = '', cause: StampRow['cause'];
  for (const [name, pass] of passes) {
    const started = performance.now();
    const all = await pass(), seen = all.filter((c) => !DOQFY.test(c.text)), codes = seen.filter((c) => c.format !== UNREAD_QR);
    sticker ||= seen.length < all.length;
    anyCode ||= codes.length > 0;
    unreadQr ||= codes.length < seen.length;
    steps.push([name, Math.round(performance.now() - started)]);
    links ||= codes.some((c) => /^https?:\/\//i.test(c.text));
    const found = findMatches(await codesToGathered(codes));
    const egras = codes.find((c) => EGRAS.test(c.text))?.text;
    if (!found.some(strong) && egras && portal && !portalNote) {
      // Haryana: the QR only links to the e-GRAS portal, which returns the stamp's soft copy. Read that instead.
      try { found.push(...findMatches([{ text: await portal(egras), from: 'e-GRAS portal' }])); portalNote = 'Read from the e-GRAS portal soft copy'; }
      catch (e) { portalNote = `e-GRAS portal could not be read: ${(e as Error).message}`; cause = navigator.onLine ? 'portal' : 'internet'; }
    }
    if (found.some(strong)) {
      codeMatches = found.filter(strong); readBy = name;
      const spot = codes.find((c) => c.area)?.area; // DOQFY's own QR is already filtered out of codes
      if (spot) spots?.add(spot);
      for (const c of codes) spots?.learn(c.text);
      break;
    }
    if (!fallback.length) { fallback = found; if (found.length) readBy = name; }
    if (trusted) break; // trusted text: one cheap pass to fill in fields, never the slow ones
    // Nothing at all after the 300 dpi read (no code, not even DOQFY's, and no number in the OCR text): one cheap look
    // for anything code-like before the slow steps (~5 s). Agreement pages without a stamp stop here in about 1 s.
    if (name === '300 dpi' && !codes.length && !textMatches.length) {
      const lookStarted = performance.now(), signs = (await decode(await at300(), 'look')).length;
      steps.push(['quick check', Math.round(performance.now() - lookStarted)]);
      if (!signs) { quick = true; break; }
    }
  }
  if (!codeMatches.length) codeMatches = fallback;
  // No code and no text: perhaps traditional paper. Not where a QR link or a portal is the known reason.
  if (type !== 'traditional' && !codeMatches.length && !textMatches.length && !links && !cause) {
    const serial = await printed();
    if (serial) { trace?.({ readBy: 'printed number', steps }); return serial; }
  }
  trace?.({ readBy: readBy || (quick ? 'quick check: no code' : ''), steps });

  if (codeMatches.length > 1) return { ...EMPTY, status: 'Check', note: `${codeMatches.length} stamp numbers on one page` };
  const code = codeMatches[0];
  if (trusted) {
    if (code && code.number !== trusted.number) return { ...result(code, 'Check'), note: `Text says ${trusted.number}, code says ${code.number}` };
    return result({ ...trusted, fields: { ...code?.fields, ...trusted.fields } }, 'Renamed');
  }
  if (code) {
    const ocrNo = textMatches.find((m) => m.number !== code.number);
    // Bihar paper carries a franking imprint beside its e-Stamp QR, whose number is the one wanted. A franking number
    // alone is fine on franking-only paper (Telangana), but not where a QR stayed unread or the scan's text says Bihar.
    const bihar = code.from === 'Data Matrix' && (unreadQr || /Government of Bihar|\bBR\d{6}/i.test(text));
    const partial = code.from === 'Code 128' ? 'Only the certificate number (barcode); other fields missing'
      : bihar ? 'Only the franking number was read; the page also has a QR or Bihar e-Stamp whose number was not' : '';
    const barcodeNote = '';
    const via = code.from === 'e-GRAS portal' ? portalNote : '';
    return result(code, partial ? 'Check' : 'Renamed', [partial, via, ocrNo ? `OCR text said ${ocrNo.number}; code used` : ''].filter(Boolean).join('. '));
  }
  if (textMatches.length === 1) return result(textMatches[0], 'Check', 'Read from the scan app\'s OCR text only; check against the paper');
  // No "a QR is there but blurred" reason: seals and printing look like one to the detector (seen on Goa, Sikkim, West
  // Bengal paper), so it is only said that nothing was read.
  const why: Why = cause ? 'portal' : links ? 'link' : anyCode ? 'no-number' : sticker ? 'sticker' : quick ? 'no-code' : 'unreadable';
  return { ...EMPTY, cause, why, note: portalNote || serialNote || (links ? 'QR holds only a web link (e.g. MP SAMPADA); no number inside'
    : why === 'no-code' ? 'No code on the page (quick check); slow steps skipped' : WHY[why]) };
}


/** Every page's text of a PDF given as bytes (the e-GRAS soft copy). */
export async function pdfText(data: Uint8Array): Promise<string> {
  const task = openPdf(data);
  try {
    const pdf = await task.promise, out: string[] = [];
    for (let p = 1; p <= pdf.numPages; p++)
      out.push((await (await pdf.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join(''));
    return out.join('\n');
  } finally { await task.destroy(); }
}
