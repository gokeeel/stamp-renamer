import { editNumber, StampRow } from '../engine/batch';

export interface Column {
  header: string;
  value: (r: StampRow) => string | number;
  /** Present on columns a person may correct in Sheet view; the rest are worked out from the number. */
  edit?: (r: StampRow, v: string) => StampRow;
}

/** Fixed columns first, then every field any stamp carried ("Excel must contain every data possible"). */
export function columns(rows: StampRow[]): Column[] {
  const fixed: Column[] = [
    { header: 'Original file', value: (r) => r.path }, { header: 'Page', value: (r) => r.page },
    { header: 'Pages in file', value: (r) => r.pages }, { header: 'New file name', value: (r) => r.newName },
    { header: 'Status', value: (r) => r.status }, { header: 'Number', value: (r) => r.number, edit: editNumber },
    { header: 'Number type', value: (r) => r.numberType }, { header: 'System', value: (r) => r.system },
    { header: 'State', value: (r) => r.state }, { header: 'Read from', value: (r) => r.readFrom },
    { header: 'Note', value: (r) => r.note, edit: (r, note) => ({ ...r, note }) },
  ];
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.fields)))].filter((k) => k !== 'format').sort();
  return [...fixed, ...keys.map((k): Column => ({ header: k, value: (r) => r.fields[k] ?? '', edit: (r, v) => ({ ...r, fields: { ...r.fields, [k]: v } }) }))];
}

/** Text from a document must never run as a spreadsheet formula. */
export const safeCell = (v: string | number) =>
  typeof v === 'string' && /^[=+\-@\t\r＝＋－＠]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
