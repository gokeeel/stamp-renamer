import { NumberType, Source } from '../readers/match';
import type { Cause } from './errors';

export type ReadFromSource = Source | 'Edited' | 'OCR retry' | '';

export type Status = 'Renamed' | 'Duplicate' | 'Check' | 'No stamp found' | 'Error' | 'Edited';

/** What the person says the batch holds. It only changes which reading step goes first: every step still follows. */
export type StampType = 'auto' | 'telangana' | 'traditional';

/** Why a page has no stamp number: what to work on is the reason that happens most, not the latest odd file. */
export const WHY = {
  unreadable: 'No code could be read (blurred, or only a printed number)',
  'no-number': 'A code was read, but holds no stamp number we know',
  link: 'The QR holds only a web link, no number',
  portal: 'The government portal could not be read',
  sticker: 'Only a DOQFY sticker could be read',
  'no-code': 'No code found on the page',
};
export type Why = keyof typeof WHY;
/** The pages still without a number, counted by reason, the commonest first. */
export function whyCounts(rows: StampRow[]): { label: string; count: number }[] {
  const n = new Map<Why, number>();
  for (const r of rows) if (r.status === 'No stamp found' && r.why) n.set(r.why, (n.get(r.why) ?? 0) + 1);
  return [...n].sort((a, z) => z[1] - a[1]).map(([why, count]) => ({ label: WHY[why], count }));
}

export interface StampRow {
  id: number; file: string; path: string; page: number; pages: number;
  number: string; numberType: NumberType | ''; system: string; state: string; readFrom: ReadFromSource;
  status: Status; note: string; newName: string; fields: Record<string, string>;
  /** Why it could not be read (or read in full), so failures are counted by reason and only the right ones are resumed. */
  cause?: Cause;
  /** For a page with no number: see WHY. */
  why?: Why;
  /** "Already in BFL-PB, 22 Dec": the same number on another scan in this laptop's history. A warning; it blocks nothing. */
  seen?: string;
}

/** What the count cards, the status list and Export filter by: a status, or "Seen before", which can go with any status. */
export const SEEN = 'Seen before';
export const hasStatus = (r: StampRow, s: string): boolean => !s || (s === SEEN ? !!r.seen : r.status === s);

const stem = (file: string) => file.replace(/\.pdf$/i, '');

/** Batch rules: duplicates and the name each page gets in the ZIP. Pure; returns new rows. */
export function finalise(rows: StampRow[]): StampRow[] {
  const count = new Map<string, number>();
  for (const r of rows) if (r.number) count.set(r.number, (count.get(r.number) ?? 0) + 1);
  return rows.map((r) => {
    const dup = !!r.number && count.get(r.number)! > 1;
    const status: Status = dup ? 'Duplicate' : r.status === 'Duplicate' ? (r.readFrom === 'Edited' ? 'Edited' : 'Renamed') : r.status;
    const note = dup ? `Same number on ${count.get(r.number)} pages` : r.status === 'Duplicate' ? '' : r.note;
    // Edited and Renamed both go to renamed/; Check and others go to check/.
    const newName = status === 'Error' ? ''
      : (status === 'Renamed' || status === 'Edited') && r.number ? `renamed/${r.number}.pdf`
      : `check/${stem(r.file)}_p${r.page}.pdf`;
    return { ...r, status, note, newName };
  });
}

/** Every number format a stamp can carry, for checking what a person typed. */
const FORMATS: Record<string, RegExp> = {
  'SHCIL e-Stamp': /^IN-[A-Z]{2}\d{14}[A-Z]$/, 'Bihar': /^BR\d{21}$/, 'Kerala Treasury': /^\d{18}$/,
  'Jharkhand receipt': /^[0-9a-f]{20}$/, 'e-Franking': /^\d{20}-\d{8}$/,
  'Haryana e-GRAS': /^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{8,16}$/,
  'printed serial': /^\d{0,2}[A-Z]{0,2}\d{6}$/, // paper with a printed number only: 000001, AA000001, 00AA000001
};

/**
 * Does a hand-typed number look wrong? Returns a short reason (the row becomes Check), or null to accept it.
 * `row` is the page it was typed on: its system, state and what the reader saw, for context.
 */
export function numberProblem(number: string, row: StampRow): string | null {
  if (/^IN/.test(number) || row.system === 'SHCIL e-Stamp')
    return FORMATS['SHCIL e-Stamp'].test(number) ? null : 'should be IN-, 2 letters, 14 digits, 1 letter';
  if (/^BR\d{7,}/.test(number) || row.system === 'Bihar') return FORMATS['Bihar'].test(number) ? null : 'should be BR and 21 digits';
  const own = FORMATS[row.system];
  if (own) return own.test(number) ? null : `not a ${row.system} number`;
  return Object.values(FORMATS).some((f) => f.test(number)) ? null : 'not a known stamp number format';
}

/** Stamp numbers are capital letters, digits and hyphens (IN-KA…, BR…, R0272026H2211): anything else is a typing slip.
 *  Only Jharkhand's 20-character receipt numbers are lower case, as printed and as the reader gives them. */
export const cleanNumber = (v: string) => {
  const n = v.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return /^[0-9A-F]{20}$/.test(n) ? n.toLowerCase() : n;
};

/** A person corrects a number in Sheet view. finalise() afterwards re-checks duplicates and names. */
export function editNumber(r: StampRow, value: string): StampRow {
  if (r.status === 'Error' && !r.page) return r;
  const number = cleanNumber(value);
  const problem = number ? numberProblem(number, r) : null;
  const status: Status = !number ? 'No stamp found' : problem ? 'Check' : 'Edited';
  return { ...r, number, status, readFrom: 'Edited', note: ['Edited by hand', problem].filter(Boolean).join(': ') };
}

/** In review a person compared the number with the page and it is right: a Check page is done. finalise() re-checks duplicates. */
export function confirmNumber(r: StampRow): StampRow {
  return r.status === 'Check' && r.number ? { ...r, status: 'Renamed', note: 'Checked by hand' } : r;
}
