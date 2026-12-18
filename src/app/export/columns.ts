import { StampRow } from '../engine/batch';

/** Fixed columns first, then every field any stamp carried ("Excel must contain every data possible"). */
export function columns(rows: StampRow[]): { header: string; value: (r: StampRow) => string | number }[] {
  const fixed: { header: string; value: (r: StampRow) => string | number }[] = [
    { header: 'Original file', value: (r) => r.path }, { header: 'Page', value: (r) => r.page },
    { header: 'Pages in file', value: (r) => r.pages }, { header: 'New file name', value: (r) => r.newName },
    { header: 'Status', value: (r) => r.status }, { header: 'Number', value: (r) => r.number },
    { header: 'Number type', value: (r) => r.numberType }, { header: 'System', value: (r) => r.system },
    { header: 'State', value: (r) => r.state }, { header: 'Read from', value: (r) => r.readFrom },
    { header: 'Note', value: (r) => r.note },
  ];
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.fields)))].filter((k) => k !== 'format').sort();
  return [...fixed, ...keys.map((k) => ({ header: k, value: (r: StampRow) => r.fields[k] ?? '' }))];
}

/** Text from a document must never run as a spreadsheet formula. */
export const safeCell = (v: string | number) =>
  typeof v === 'string' && /^[=+\-@\t\r＝＋－＠]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
