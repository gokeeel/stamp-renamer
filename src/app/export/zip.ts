import { ParseSpeeds, PDFDocument } from 'pdf-lib';
import { strToU8 } from 'fflate';
import { StampRow } from '../engine/batch';
import { toCsv } from './csv';
import { pageStore } from './page-store';
import { crc32, StoredZip } from './stored-zip';

/** Lets the page draw and answer clicks. Not with setTimeout: in a tab behind another one that takes a full second. */
const turn = () => new Promise<void>((ok) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); ok(); };
  port2.postMessage(0);
});

/** Starts the work on up to four items at a time, and hands each result over in order. */
async function* fourAtOnce<T, R>(items: T[], work: (item: T) => Promise<R>): AsyncGenerator<[T, R]> {
  const going: Promise<R>[] = [];
  for (let i = 0; i < items.length; i++) {
    while (going.length < 4 && i + going.length < items.length) {
      const next = work(items[i + going.length]);
      next.catch(() => {}); // a failure is thrown below, when it is this item's turn
      going.push(next);
    }
    yield [items[i], await going.shift()!];
  }
}

/** Pages cut out of longer PDFs are put away about this many bytes at a time. */
const LOT = 32e6;

/** The only page of its file goes in as it is: no splitting, and the ZIP points to the file on disk. */
const whole = (list: StampRow[]) => list.length === 1 && list[0].pages === 1;

/**
 * stamp-list.csv + renamed/<number>.pdf + check/<file>_p<N>.pdf, one PDF per stamp page. `done` hears how many stamps are in.
 * Nothing here may wait on a timer. pdf-lib pauses with them unless told not to (Fastest, Infinity), and with another tab in
 * front the browser stretches each pause to a second: 200 pages took 49 s instead of 1.4.
 */
export async function toZip(rows: StampRow[], files: Map<string, File>, done: (stamps: number, all: number) => void = () => {}): Promise<Blob> {
  const zip = new StoredZip(), names = new Set<string>(), keep = pageStore();
  const add = (name: string, crc: number, size: number, data: Blob) => {
    let n = name, k = 1;
    while (names.has(n)) n = name.replace(/\.pdf$/, ` (${++k}).pdf`);
    names.add(n);
    zip.add(n, crc, size, data);
  };
  let cut: { name: string; crc: number; bytes: Uint8Array }[] = [], size = 0;
  const putAway = async () => {
    if (!cut.length) return;
    const lot = await keep(cut.map((c) => c.bytes));
    let at = 0;
    for (const { name, crc, bytes } of cut) add(name, crc, bytes.length, lot.slice(at, at += bytes.length));
    cut = []; size = 0;
  };
  const csv = strToU8(toCsv(rows));
  add('stamp-list.csv', crc32(csv), csv.length, new Blob([csv as BlobPart]));
  const byFile = new Map<string, StampRow[]>();
  for (const r of rows) if (r.newName && files.has(r.path)) byFile.set(r.path, [...(byFile.get(r.path) ?? []), r]);
  const all = [...byFile.values()].reduce((n, list) => n + list.length, 0);
  const read = (path: string) => files.get(path)!.arrayBuffer().catch(() => { throw new Error(`${path} cannot be opened any more: it was moved, renamed or changed after it was read.`); });
  let count = 0;
  // Reading ahead halves the time for thousands of small files. A PDF with more pages can be 100 MB: only when its turn comes.
  for await (const [[path, list], ahead] of fourAtOnce([...byFile], async ([path, list]) => (whole(list) ? read(path) : undefined))) {
    const bytes = new Uint8Array(ahead ?? await read(path));
    const src = ahead ? undefined : await PDFDocument.load(bytes, { ignoreEncryption: true, parseSpeed: ParseSpeeds.Fastest });
    for (const r of list) {
      if (src) {
        const one = await PDFDocument.create();
        const [p] = await one.copyPages(src, [r.page - 1]);
        one.addPage(p);
        const made = await one.save({ objectsPerTick: Infinity });
        cut.push({ name: r.newName, crc: crc32(made), bytes: made });
        if ((size += made.length) > LOT) await putAway();
      } else {
        await putAway(); // the pages before it come first
        add(r.newName, crc32(bytes), bytes.length, files.get(path)!);
      }
      done(++count, all);
      await turn();
    }
  }
  await putAway();
  return zip.blob();
}
