import { NumberType, Source } from '../readers/match';

export type Status = 'Renamed' | 'Duplicate' | 'Check' | 'No stamp found' | 'Error';

export interface StampRow {
  id: number; file: string; path: string; page: number; pages: number;
  number: string; numberType: NumberType | ''; system: string; state: string; readFrom: Source | 'Edited' | '';
  status: Status; note: string; newName: string; fields: Record<string, string>;
}

const stem = (file: string) => file.replace(/\.pdf$/i, '');

/** Batch rules: duplicates and the name each page gets in the ZIP. Pure; returns new rows. */
export function finalise(rows: StampRow[]): StampRow[] {
  const count = new Map<string, number>();
  for (const r of rows) if (r.number) count.set(r.number, (count.get(r.number) ?? 0) + 1);
  return rows.map((r) => {
    const dup = !!r.number && count.get(r.number)! > 1;
    const status: Status = dup ? 'Duplicate' : r.status === 'Duplicate' ? 'Renamed' : r.status;
    const note = dup ? `Same number on ${count.get(r.number)} pages` : r.status === 'Duplicate' ? '' : r.note;
    const newName = status === 'Error' ? ''
      : r.number && !dup ? `renamed/${r.number}.pdf`
      : `check/${stem(r.file)}_p${r.page}.pdf`;
    return { ...r, status, note, newName };
  });
}

/**
 * Does a hand-typed number look wrong? Returns a short reason (the row becomes Check), or null to accept it.
 * `row` is the page it was typed on: its system, state and what the reader saw, for context.
 */
export function numberProblem(number: string, row: StampRow): string | null {
  // TODO(human)
  return null;
}

/** Stamp numbers are capital letters, digits and hyphens (IN-KA…, BR…, R0272026H2211): anything else is a typing slip. */
export const cleanNumber = (v: string) => v.toUpperCase().replace(/[^A-Z0-9-]/g, '');

/** A person corrects a number in Sheet view. finalise() afterwards re-checks duplicates and names. */
export function editNumber(r: StampRow, value: string): StampRow {
  if (r.status === 'Error' && !r.page) return r; // the whole file would not open: no page to rename
  const number = cleanNumber(value);
  const problem = number ? numberProblem(number, r) : null;
  const status: Status = !number ? 'No stamp found' : problem ? 'Check' : 'Renamed';
  return { ...r, number, status, readFrom: 'Edited', note: ['Edited by hand', problem].filter(Boolean).join(': ') };
}

/** In review a person compared the number with the page and it is right: a Check page is done. finalise() re-checks duplicates. */
export function confirmNumber(r: StampRow): StampRow {
  return r.status === 'Check' && r.number ? { ...r, status: 'Renamed', note: 'Checked by hand' } : r;
}
