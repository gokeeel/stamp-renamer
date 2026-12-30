import { SYSTEMS } from '../readers/systems';

export interface VendorCheck { matched: string[]; missing: string[]; extra: string[] }

/**
 * Compare what the vendor says they sent (pasted Excel cells, CSV, email or PDF text) with the numbers read from the scans.
 * missing = on the list, not in the scans; extra = scanned, not on the list.
 * ponytail: "missing" only knows numbers a reading rule recognises without a label (SHCIL IN-…, Bihar BR…); a Kerala,
 * Jharkhand or Haryana number on the list can match a scan but is not reported missing. Add list rules once a vendor sample exists.
 */
export function vendorCheck(text: string, scanned: string[]): VendorCheck {
  const t = text.toUpperCase();
  const listed = [...new Set(SYSTEMS.flatMap((s) => s.find({ text: t, from: 'Text' })).map((f) => f.number))];
  const scans = [...new Set(scanned.filter(Boolean))];
  const onList = (n: string) => t.includes(n.toUpperCase());
  return { matched: scans.filter(onList), missing: listed.filter((n) => !scans.includes(n)), extra: scans.filter((n) => !onList(n)) };
}

/** The text of a vendor's list: a PDF's text layer, every cell of an Excel workbook, or a CSV / text file as it is. */
export async function fileText(file: File): Promise<string> {
  const ext = file.name.toLowerCase().split('.').pop();
  if (ext === 'csv' || ext === 'txt') return file.text();
  if (ext === 'pdf') {
    const { pdfText } = await import('./page-reader');
    const text = await pdfText(new Uint8Array(await file.arrayBuffer()));
    // ponytail: a scanned list has no text layer and is not OCR'd here; the vendor's own PDF or Excel usually has text.
    if (!text.trim()) throw new Error('This PDF has no text (it is a scan). Use the vendor\'s Excel or a PDF with selectable text.');
    return text;
  }
  if (ext === 'xlsx') {
    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const lines: string[] = [];
    wb.eachSheet((ws) => ws.eachRow((row) => { const cells: string[] = []; row.eachCell((c) => cells.push(c.text)); lines.push(cells.join('\t')); }));
    return lines.join('\n');
  }
  throw new Error(`${file.name}: choose a PDF, Excel (.xlsx), CSV or text file. An old .xls opens in Excel and saves as .xlsx.`);
}
