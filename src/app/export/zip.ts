import { PDFDocument } from 'pdf-lib';
import { strToU8, zipSync, Zippable } from 'fflate';
import { StampRow } from '../engine/batch';
import { toCsv } from './csv';

/** stamp-list.csv + renamed/<number>.pdf + check/<file>_p<N>.pdf, one PDF per stamp page. Built in memory. */
export async function toZip(rows: StampRow[], files: Map<string, File>): Promise<Blob> {
  const out: Zippable = { 'stamp-list.csv': strToU8(toCsv(rows)) };
  const unique = (name: string) => {
    let n = name, k = 1;
    while (n in out) n = name.replace(/\.pdf$/, ` (${++k}).pdf`);
    return n;
  };
  const byFile = new Map<string, StampRow[]>();
  for (const r of rows) if (r.newName) byFile.set(r.path, [...(byFile.get(r.path) ?? []), r]);
  for (const [path, list] of byFile) {
    const file = files.get(path);
    if (!file) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (list.length === 1 && list[0].pages === 1) { out[unique(list[0].newName)] = [bytes, { level: 0 }]; continue; } // whole file, byte-for-byte
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    for (const r of list) {
      const one = await PDFDocument.create();
      const [p] = await one.copyPages(src, [r.page - 1]);
      one.addPage(p);
      out[unique(r.newName)] = [await one.save(), { level: 0 }]; // PDFs are already compressed
    }
  }
  return new Blob([zipSync(out) as BlobPart], { type: 'application/zip' });
}
