import { StampRow } from '../engine/batch';
import { columns, safeCell } from './columns';

const STATUS_FILL: Record<string, string> = { Renamed: 'FFE9F8E7', Duplicate: 'FFFBE3DB', Check: 'FFFFF0D9', 'No stamp found': 'FFEEF0F4', Error: 'FFFBE3DB' };

/** XLSX in DOQFY colours: purple header, frozen top row, filters, a coloured Status cell. exceljs loads on demand. */
export async function toXlsx(rows: StampRow[]): Promise<Blob> {
  const { Workbook } = await import('exceljs');
  const wb = new Workbook();
  const ws = wb.addWorksheet('Stamps', { views: [{ state: 'frozen', ySplit: 1 }] });
  const cols = columns(rows);
  ws.columns = cols.map((c) => ({ header: c.header, width: Math.min(40, Math.max(10, c.header.length + 4)) }));
  for (const r of rows) ws.addRow(cols.map((c) => safeCell(c.value(r))));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF612E86' } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  const statusCol = cols.findIndex((c) => c.header === 'Status') + 1;
  ws.getColumn(statusCol).eachCell((cell, n) => {
    if (n > 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: STATUS_FILL[String(cell.value)] ?? 'FFFFFFFF' } };
  });
  return new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
