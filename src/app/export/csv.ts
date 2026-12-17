import { StampRow } from '../engine/batch';
import { columns, safeCell } from './columns';

const cell = (v: string | number) => {
  const s = String(safeCell(v));
  return /[",\r\n]/.test(s) || s.startsWith("'") ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV with a BOM so Excel opens Hindi/Tamil names correctly. */
export function toCsv(rows: StampRow[]): string {
  const cols = columns(rows);
  return '\uFEFF' + [cols.map((c) => cell(c.header)), ...rows.map((r) => cols.map((c) => cell(c.value(r))))]
    .map((line) => line.join(',')).join('\r\n');
}
