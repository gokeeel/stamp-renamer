import { Injectable, signal } from '@angular/core';
import { getDocument, GlobalWorkerOptions, PDFDocumentProxy } from 'pdfjs-dist';
import { finalise, StampRow } from './batch';
import { Decode, readPage, render } from './page-reader';
import type { DecodeReply } from './barcode.worker';

GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

export interface InputFile { file: File; path: string }
/** fileNo = files opened so far; done / pages = pages finished / pages found so far. */
export interface Progress { running: boolean; file: string; fileNo: number; files: number; done: number; pages: number; startedAt: number }

/** One unit of work: a page to read, or a whole file that failed before its pages could be listed. */
interface Job { seq: number; base: Pick<StampRow, 'file' | 'path' | 'page' | 'pages'>; pdf?: PDFDocumentProxy; release?: () => void; error?: string }

// ponytail: 2-4 lanes; each holds a 600 dpi page (~140 MB) while it works, so more lanes trade memory for little speed.
const LANES = Math.min(4, Math.max(2, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 4) / 2)));

@Injectable({ providedIn: 'root' })
export class EngineService {
  readonly rows = signal<StampRow[]>([]);
  readonly progress = signal<Progress>({ running: false, file: '', fileNo: 0, files: 0, done: 0, pages: 0, startedAt: 0 });
  /** Original files by path, for the ZIP and the page preview. Never leaves the browser. */
  readonly files = new Map<string, File>();

  /** One barcode worker per lane, so pages are decoded in parallel. */
  private decoders: Decode[] = [];

  private newDecoder(): Decode {
    const worker = new Worker(new URL('./barcode.worker', import.meta.url), { type: 'module' });
    const pending = new Map<number, (r: DecodeReply) => void>();
    let nextId = 0;
    worker.onmessage = ({ data }: MessageEvent<DecodeReply>) => { pending.get(data.id)?.(data); pending.delete(data.id); };
    return (image, cleanup) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, (r) => (r.error ? reject(new Error(`Barcode reader failed: ${r.error}`)) : resolve(r.codes)));
      worker.postMessage({ id, image, cleanup }, [image.data.buffer]);
    });
  }

  clear(): void { this.rows.set([]); this.files.clear(); }

  /** Apply a person's correction to one row, then re-run the batch rules (duplicates, names). */
  edit(id: number, change: (r: StampRow) => StampRow): void {
    this.rows.update((rows) => finalise(rows.map((r) => (r.id === id ? change(r) : r))));
  }

  async run(inputs: InputFile[]): Promise<void> {
    this.progress.set({ running: true, file: '', fileNo: 0, files: inputs.length, done: 0, pages: 0, startedAt: Date.now() });
    while (this.decoders.length < LANES) this.decoders.push(this.newDecoder());
    const jobs = this.jobs(inputs); // an async generator queues concurrent next() calls, so lanes share it safely
    try { await Promise.all(this.decoders.map(async (decode) => { for await (const job of jobs) await this.process(job, decode); })); }
    finally { this.progress.update((s) => ({ ...s, running: false })); }
  }

  /** Pages in file order. A PDF stays open until its last page is read, then it is freed. */
  private async *jobs(inputs: InputFile[]): AsyncGenerator<Job> {
    for (const [k, { file, path }] of inputs.entries()) {
      this.files.set(path, file);
      this.progress.update((s) => ({ ...s, file: path, fileNo: k + 1 }));
      const base = { file: file.name, path, page: 0, pages: 0 }, seq = (k + 1) * 100_000; // ponytail: < 100,000 pages per PDF
      if (!/\.pdf$/i.test(file.name)) { yield { seq, base, error: 'Not a PDF' }; continue; }
      let task: ReturnType<typeof getDocument> | undefined, pdf: PDFDocumentProxy;
      try { task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) }); pdf = await task.promise; } catch (e) {
        await task?.destroy();
        yield { seq, base, error: (e as Error)?.name === 'PasswordException' ? 'Password-protected PDF' : `PDF could not be opened: ${(e as Error)?.message ?? e}` };
        continue;
      }
      const n = pdf.numPages;
      if (!n) { await task!.destroy(); continue; }
      this.progress.update((s) => ({ ...s, pages: s.pages + n }));
      let left = n;
      const release = () => { if (--left === 0) void task!.destroy(); }; // frees the worker's copy of the PDF
      for (let p = 1; p <= n; p++) yield { seq: seq + p, base: { ...base, page: p, pages: n }, pdf, release };
    }
  }

  private async process({ seq, base, pdf, release, error }: Job, decode: Decode): Promise<void> {
    if (error || !pdf) return this.add(seq, { ...base, status: 'Error', note: error ?? '' });
    try {
      const page = await pdf.getPage(base.page);
      try { this.add(seq, { ...base, ...(await readPage(page, decode)) }); } finally { page.cleanup(); }
    } catch (e) {
      this.add(seq, { ...base, status: 'Error', note: `Page could not be read: ${e}` });
    } finally {
      release!();
      this.progress.update((s) => ({ ...s, done: s.done + 1 }));
    }
  }

  /** Render one page for the preview panel. */
  async preview(path: string, pageNo: number): Promise<ImageData | null> {
    const file = this.files.get(path);
    if (!file || !pageNo) return null;
    const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    try { return await render(await (await task.promise).getPage(pageNo), 110); } finally { await task.destroy(); }
  }

  /** Pages finish out of order; seq (file, then page) keeps the list in file order and doubles as the row id. */
  private add(seq: number, r: Partial<StampRow> & Pick<StampRow, 'file' | 'path' | 'page' | 'pages' | 'status'>): void {
    const row: StampRow = { number: '', numberType: '', system: '', state: '', readFrom: '', note: '', newName: '', fields: {}, ...r, id: seq };
    this.rows.update((rows) => finalise([...rows, row].sort((a, b) => a.id - b.id)));
  }
}
