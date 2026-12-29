/** Traditional stamp paper carries only a printed serial number in red ink ("B 460101", "BB 522753"): no code to read. */
export const SERIAL_SYSTEM = 'printed serial';

/** Fewer red pixels than this at 300 dpi cannot be a serial number: most pages without one stop here, at no cost. */
const MIN_RED = 800;

/**
 * Part of a page (top and bottom as fractions of its height) with only its red and orange ink kept, as black on white.
 * That removes black print, blue and purple stamps and handwriting. `gap` is how much redder than green a dot must be: a
 * smaller one keeps pale ink. Null when there is hardly any red ink.
 */
export function redInk(img: Pick<ImageData, 'data' | 'width' | 'height'>, top: number, bottom: number, gap: number): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } | null {
  const y0 = Math.round(img.height * top), height = Math.round(img.height * bottom) - y0;
  const from = y0 * img.width * 4, d = img.data, data = new Uint8ClampedArray(img.width * height * 4).fill(255);
  let red = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = d[from + i];
    if (r > 110 && r - d[from + i + 1] > gap) { data[i] = data[i + 1] = data[i + 2] = 0; red++; }
  }
  return red < MIN_RED ? null : { data, width: img.width, height };
}

/**
 * Where the stamp's artwork ends, as a fraction of the page height; the number is printed just below it. Read together with
 * the artwork, its lattice and "100100" pattern take seconds and can hide the number. The artwork is any 16 rows in the
 * upper half with colour (red, blue or green paper alike) across more than half the width: a line of print never reaches
 * that. Null when there is none, or when the colour goes on to the middle of the page (tinted paper).
 */
export function artworkEnd({ data: d, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>): number | null {
  const STEP = 16, last = Math.round(height * 0.5) - STEP;
  for (let y = last; y >= height * 0.15; y -= STEP) {
    let across = 0;
    for (let x = 0; x < width; x++) for (let k = 0; k < STEP; k++) {
      const i = ((y + k) * width + x) * 4;
      if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 60) { across++; break; }
    }
    if (across > width / 2) return y === last ? null : (y + STEP) / height;
  }
  return null;
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Line { words: { text: string; bbox: Box }[] }

/** Is there ink just left of this box (up to three letters away)? Then part of the number was not read. */
export function inkLeft({ data, width }: Pick<ImageData, 'data' | 'width'>, b: Box): boolean {
  const h = b.y1 - b.y0, from = Math.max(0, Math.round(b.x0 - 3 * h)), to = Math.round(b.x0 - 0.25 * h);
  let ink = 0;
  for (let y = b.y0; y < b.y1; y++) for (let x = from; x < to; x++) if (!data[(y * width + x) * 4]) ink++;
  return ink > 0.015 * h * Math.max(0, to - from);
}

/**
 * The one serial number among the lines read. Printed forms: "85AA 084001" (Odisha), "BB 522753", "B 460101" and, on
 * Nagaland paper, only "814601". Two different ones: neither can be trusted. A number that may have lost its first
 * letters or digits (ink left of it) is not given at all: unread is better than wrong.
 */
export function findSerial(lines: Line[], cut: (b: Box) => boolean): string {
  const lettered = new Set<string>(), plain = new Set<string>();
  for (const { words } of lines) {
    const starts: number[] = [];
    let text = '';
    for (const w of words) { starts.push(text.length); text += w.text.trim() + ' '; }
    for (const m of text.matchAll(/(?<![A-Za-z0-9])(?:(\d{1,2}) ?)?([A-Z]{1,2}) ?(\d{6})(?![A-Za-z0-9])/g)) {
      const [, digits = '', letters, number] = m, first = words[starts.filter((at) => at <= m.index).length - 1];
      if (digits.length === 1 || (letters.length === 2 && !digits && cut(first.bbox))) continue;
      lettered.add(digits + letters + number);
    }
    // Six digits count only alone on their line; 0s and 1s are the "100100" pattern of the artwork.
    if (/^\d{6}$/.test(text.trim()) && !/^[01]+$/.test(text.trim()) && !cut(words[0].bbox)) plain.add(text.trim());
  }
  const found = lettered.size ? lettered : plain;
  return found.size === 1 ? [...found][0] : '';
}
