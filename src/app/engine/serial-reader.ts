import type { Worker as OcrWorker } from 'tesseract.js';
import { artworkEnd, findSerial, inkLeft, redInk } from './serial';
import { findMatches } from '../readers/match';

/**
 * Normalise OCR text before stamp-number pattern matching.
 * Tesseract makes systematic character substitutions: O↔0, B↔8, C↔0, I/l↔1.
 * It also inserts spaces mid-number. Fix all of these before matching.
 */
export function normaliseOcrText(text: string): string {
  let t = text;
  // Remove spaces inside number runs: "BR038163911 795424969353" → "BR038163911795424969353"
  t = t.replace(/([A-Z0-9]{3,})\s+([0-9]{3,})/gi, '$1$2');
  // Fix IN-XX... SHCIL numbers: O→0, C→0, B→8, I/l→1 in the digit section
  t = t.replace(/IN-([A-Z]{1,3})([A-Z0-9]{12,16})([A-Z])/gi, (_, st, mid, end) => {
    const fixed = mid.replace(/O/g, '0').replace(/C/g, '0').replace(/B/g, '8').replace(/[Il]/g, '1');
    return `IN-${st.toUpperCase()}${fixed}${end.toUpperCase()}`;
  });
  // Fix Bihar BR numbers: O/C→0, B→8, I/l→1, strip non-digits, keep exactly 21
  t = t.replace(/BR([A-Z0-9\s]{15,30})/gi, (_, body) => {
    const digits = body.replace(/\s/g, '').replace(/O/gi, '0').replace(/C/g, '0')
      .replace(/B/g, '8').replace(/[Il]/g, '1').replace(/[^0-9]/g, '');
    return `BR${digits.substring(0, 21)}`;
  });
  return t;
}

/**
 * Extract Certificate Issued Date from OCR text.
 * Covers: SHCIL label, MH inline date, Bihar no-label fallback.
 */
export function extractIssuedDate(text: string): string {
  const D = /(\d{1,2}[-\/][A-Za-z]{3,9}[-\/]\d{4}(?:\s+\d{1,2}:\d{2}\s*[AP]M)?)/i;
  // Primary: standard label
  const lm = text.match(/(?:certificate\s+issued\s+date|issued\s+date)[^\d]*(\d{1,2}[-\/][A-Za-z]{3,9}[-\/]\d{4}(?:\s+\d{1,2}:\d{2}\s*[AP]M)?)/i);
  if (lm) return lm[1].trim();
  // MH/inline: date right after cert number on same line
  const im = text.match(/IN-[A-Z]{2}\d{14}[A-Z]\s+(\d{1,2}[-\/][A-Za-z]{3,9}[-\/]\d{4}(?:\s+\d{1,2}:\d{2}\s*[AP]M)?)/i);
  if (im) return im[1].trim();
  // Bihar: any date near "Certificate Number" label
  if (/certificate\s+number/i.test(text)) {
    const bm = text.match(D);
    if (bm) return bm[1].trim();
  }
  return '';
}

/** Reads the printed serial number off a page drawn at 300 dpi; '' when there is none. */
export type ReadSerial = (page: ImageData) => Promise<string>;

function* tries(page: ImageData) {
  const end = artworkEnd(page), [top, bottom] = end ? [end, end + 0.12] : [0.28, 0.5];
  yield redInk(page, top, bottom, 50);
  yield redInk(page, top, bottom, 35);
  yield redInk(page, 0, 0.6, 70);
}

export class SerialReader {
  private worker?: Promise<OcrWorker>;
  private closed = false;

  private open(): Promise<OcrWorker> {
    return this.worker ??= (async () => {
      const { createWorker, PSM } = (await import('tesseract.js')).default;
      const w = await createWorker('eng', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr/core', langPath: '/ocr', workerBlobURL: false, cacheMethod: 'none' });
      await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '300' });
      if (this.closed) void w.terminate();
      return w;
    })().catch((e) => { this.worker = undefined; throw e; });
  }

  read: ReadSerial = async (page) => {
    for (const ink of tries(page)) {
      if (!ink) continue;
      const canvas = new OffscreenCanvas(ink.width, ink.height);
      canvas.getContext('2d')!.putImageData(new ImageData(ink.data, ink.width, ink.height), 0, 0);
      const { data } = await (await this.open()).recognize(canvas, {}, { text: false, blocks: true });
      const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
      const number = findSerial(lines, (box) => inkLeft(ink, box));
      if (number) return number;
    }
    return '';
  };

  close(): void {
    this.closed = true;
    void this.worker?.then((w) => w.terminate()).catch(() => {});
    this.worker = undefined;
  }

  private reopen(): Promise<OcrWorker> {
    if (this.closed) { this.closed = false; }
    return this.open();
  }

  /**
   * OCR retry for "No stamp found" pages.
   * Renders top-down through 4 crops, binarises, runs Tesseract, normalises OCR errors,
   * then matches against stamp-number patterns.
   * Returns the cert number and issued date (both may be empty).
   */
  readCertNumber = async (page: ImageData): Promise<{ number: string; issuedDate: string }> => {
    const { PSM } = (await import('tesseract.js')).default;
    // Top 40% first — SHCIL layout (most states). Then bottom strips for other layouts.
    const crops: [number, number][] = [[0.0, 0.40], [0.70, 1.0], [0.40, 0.75], [0.75, 1.0]];
    let issuedDate = '';
    for (const [top, bottom] of crops) {
      const y0 = Math.round(page.height * top);
      const y1 = Math.round(page.height * bottom);
      const h = y1 - y0;
      if (h < 20) continue;
      const cropped = new ImageData(
        page.data.slice(y0 * page.width * 4, y1 * page.width * 4),
        page.width, h
      );
      // Binarise: low-brightness, low-saturation → black; else white.
      // brightness < 140 handles black text on pink/salmon backgrounds (Punjab, MH).
      const bin = new Uint8ClampedArray(cropped.data.length).fill(255);
      for (let i = 0; i < cropped.data.length; i += 4) {
        const r = cropped.data[i], g = cropped.data[i + 1], b = cropped.data[i + 2];
        if ((r + g + b) / 3 < 140 && Math.max(r, g, b) - Math.min(r, g, b) < 60) {
          bin[i] = bin[i + 1] = bin[i + 2] = 0;
        }
        bin[i + 3] = 255;
      }
      const canvas = new OffscreenCanvas(page.width, h);
      canvas.getContext('2d')!.putImageData(new ImageData(bin, page.width, h), 0, 0);
      const worker = await this.reopen();
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '300' });
      const { data } = await worker.recognize(canvas, {}, { text: true, blocks: false });
      const text = data.text ?? '';
      if (!text.trim()) continue;
      if (!issuedDate) issuedDate = extractIssuedDate(text);
      const normalised = normaliseOcrText(text);
      const matches = findMatches([{ text: normalised, from: 'OCR text' }]);
      if (matches.length === 1) return { number: matches[0].number, issuedDate };
    }
    return { number: '', issuedDate };
  };
}
