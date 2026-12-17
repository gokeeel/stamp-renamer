import { NumberType, Source } from '../readers/match';

export type Status = 'Renamed' | 'Duplicate' | 'Check' | 'No stamp found' | 'Error';

export interface StampRow {
  id: number; file: string; path: string; page: number; pages: number;
  number: string; numberType: NumberType | ''; system: string; state: string; readFrom: Source | '';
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
