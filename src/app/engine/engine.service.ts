import { Injectable, signal } from '@angular/core';
import { getDocument, GlobalWorkerOptions, PDFDocumentProxy } from 'pdfjs-dist';
import { finalise, StampRow } from './batch';
import { Decode, readPage, render } from './page-reader';
import type { DecodeReply } from './barcode.worker';

GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

export interface InputFile { file: File; path: string }
export interface Progress { running: boolean; file: string; fileNo: number; files: number; page: number; pages: number; startedAt: number }

@Injectable({ providedIn: 'root' })
export class EngineService {
  readonly rows = signal<StampRow[]>([]);
  readonly progress = signal<Progress>({ running: false, file: '', fileNo: 0, files: 0, page: 0, pages: 0, startedAt: 0 });
  /** Original files by path, for the ZIP and the page preview. Never leaves the browser. */
  readonly files = new Map<string, File>();

  private worker?: Worker;
  private pending = new Map<number, (r: DecodeReply) => void>();
  private nextId = 0;

  private decode: Decode = (image, cleanup) => {
    this.worker ??= this.startWorker();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (r) => (r.error ? reject(new Error(`Barcode reader failed: ${r.error}`)) : resolve(r.codes)));
      this.worker!.postMessage({ id, image, cleanup }, [image.data.buffer]);
    });
  };

  private startWorker(): Worker {
    const w = new Worker(new URL('./barcode.worker', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<DecodeReply>) => { this.pending.get(data.id)?.(data); this.pending.delete(data.id); };
    return w;
  }

  clear(): void { this.rows.set([]); this.files.clear(); }

  /** Apply a person's correction to one row, then re-run the batch rules (duplicates, names). */
  edit(id: number, change: (r: StampRow) => StampRow): void {
    this.rows.update((rows) => finalise(rows.map((r) => (r.id === id ? change(r) : r))));
  }

  async run(inputs: InputFile[]): Promise<void> {
    const startedAt = Date.now();
    for (const [k, { file, path }] of inputs.entries()) {
      this.files.set(path, file);
      const base = { file: file.name, path, page: 0, pages: 0 };
      this.progress.set({ running: true, file: path, fileNo: k + 1, files: inputs.length, page: 0, pages: 0, startedAt });
      if (!/\.pdf$/i.test(file.name)) { this.add({ ...base, status: 'Error', note: 'Not a PDF' }); continue; }
      let pdf: PDFDocumentProxy | undefined;
      const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
      try {
        pdf = await task.promise;
        for (let p = 1; p <= pdf.numPages; p++) {
          this.progress.update((s) => ({ ...s, page: p, pages: pdf!.numPages }));
          const page = await pdf.getPage(p);
          try { this.add({ ...base, page: p, pages: pdf.numPages, ...(await readPage(page, this.decode)) }); }
          catch (e) { this.add({ ...base, page: p, pages: pdf.numPages, status: 'Error', note: `Page could not be read: ${e}` }); }
          finally { page.cleanup(); }
        }
      } catch (e) {
        const why = (e as Error)?.name === 'PasswordException' ? 'Password-protected PDF' : `PDF could not be opened: ${(e as Error)?.message ?? e}`;
        this.add({ ...base, status: 'Error', note: why });
      } finally {
        await task.destroy(); // frees the worker's copy of the PDF
      }
    }
    this.progress.update((s) => ({ ...s, running: false }));
  }

  /** Render one page for the preview panel. */
  async preview(path: string, pageNo: number): Promise<ImageData | null> {
    const file = this.files.get(path);
    if (!file || !pageNo) return null;
    const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    try { return await render(await (await task.promise).getPage(pageNo), 110); } finally { await task.destroy(); }
  }

  private add(r: Partial<StampRow> & Pick<StampRow, 'file' | 'path' | 'page' | 'pages' | 'status'>): void {
    const row: StampRow = { id: 0, number: '', numberType: '', system: '', state: '', readFrom: '', note: '', newName: '', fields: {}, ...r };
    this.rows.update((rows) => finalise([...rows, { ...row, id: rows.length + 1 }]));
  }
}
