import { Injectable, signal } from '@angular/core';
import { GlobalWorkerOptions, PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';
import { finalise, StampRow } from './batch';
import { Decode, openPdf, pdfText, Portal, QrSpots, readPage, render } from './page-reader';
import type { DecodeReply } from './barcode.worker';
import { carryOver, forgetBatch, loadBatch, saveBatch, savedLanes, saveLanes } from './resume';
import { hasExtension, viaExtension } from './egras-extension';

GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

export interface InputFile { file: File; path: string }
/** fileNo = files opened so far; done / pages = pages finished / pages found so far. */
export interface Progress { running: boolean; file: string; fileNo: number; files: number; done: number; pages: number; startedAt: number; finishedAt: number; cancelled: boolean }

/** One unit of work: a page to read, or a whole file that failed before its pages could be listed. */
interface Job { seq: number; base: Pick<StampRow, 'file' | 'path' | 'page' | 'pages'>; pdf?: PDFDocumentProxy; release?: () => void; error?: string }

/** Which step read each page, and each step's time: collected only when a test run sets window.stampSteps = [] first. */
const STEP_LOG = (globalThis as { stampSteps?: unknown[] }).stampSteps;

// Pages read at once: the person's choice (Memory use), else 2; a PC under 4 GB starts at 1.
// Chrome reports RAM rounded down and capped at 8 GB.
const RAM_GB = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 8;

@Injectable({ providedIn: 'root' })
export class EngineService {
  readonly rows = signal<StampRow[]>([]);
  /** Pages read at once; the person picks it under Memory use. Takes effect from the next run. */
  readonly lanes = signal(savedLanes(RAM_GB < 4 ? 1 : 2));
  setLanes(n: number): void { saveLanes(n); this.lanes.set(n); }
  readonly progress = signal<Progress>({ running: false, file: '', fileNo: 0, files: 0, done: 0, pages: 0, startedAt: 0, finishedAt: 0, cancelled: false });
  private cancelled = false;
  /** This run's files, and a pending save of its rows (so a closed tab can carry on). */
  private inputs: InputFile[] = [];
  private saveTimer = 0;
  /** Original files by path, for the ZIP and the page preview. Never leaves the browser. */
  readonly files = new Map<string, File>();

  /** e-GRAS soft copies through our relay, one at a time with a pause: a batch must not flood the government site. */
  private portalChain: Promise<unknown> = Promise.resolve();
  private portal: Portal = (link) => {
    const job = this.portalChain.then(async () => {
      if (hasExtension()) return pdfText(await viaExtension(link)); // fetched from this computer (cloud relays are refused)
      const r = await fetch(`/api/egras?u=${encodeURIComponent(link)}`);
      if (!r.ok) throw new Error((await r.text()) || `relay answered ${r.status}`);
      return pdfText(new Uint8Array(await r.arrayBuffer()));
    });
    this.portalChain = job.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, 500)));
    return job;
  };

  /** One barcode worker per lane, so pages are decoded in parallel. */
  private decoders: Decode[] = [];
  /** Where QR codes sat on this run's pages so far, shared by every lane. */
  private spots = new QrSpots();
  private workers: Worker[] = [];

  private newDecoder(): Decode {
    const worker = new Worker(new URL('./barcode.worker', import.meta.url), { type: 'module' });
    this.workers.push(worker);
    const pending = new Map<number, (r: DecodeReply) => void>();
    let nextId = 0;
    worker.onmessage = ({ data }: MessageEvent<DecodeReply>) => { pending.get(data.id)?.(data); pending.delete(data.id); };
    return (image, cleanup, hints) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, (r) => (r.error ? reject(new Error(`Barcode reader failed: ${r.error}`)) : resolve(r.codes)));
      worker.postMessage({ id, image, cleanup, hints }, [image.data.buffer]);
    });
  }

  clear(): void { this.rows.set([]); this.files.clear(); }

  /** Drop a row (a page) from the results and every export, then re-run the batch rules: its duplicate twin is freed. */
  remove(id: number): void {
    this.rows.update((rows) => finalise(rows.filter((r) => r.id !== id)));
  }

  /** Apply a person's correction to one row, then re-run the batch rules (duplicates, names). */
  edit(id: number, change: (r: StampRow) => StampRow): void {
    this.rows.update((rows) => finalise(rows.map((r) => (r.id === id ? change(r) : r))));
  }

  /** Reads every page. Pages of unchanged files already read by an unfinished earlier run (closed tab) are kept, not re-read. */
  async run(inputs: InputFile[]): Promise<void> {
    this.cancelled = false;
    this.spots = new QrSpots(); // QR positions are learned per batch: a new batch may be another vendor's layout
    this.inputs = inputs;
    this.previewWorker ??= new PDFWorker();
    const kept = carryOver(loadBatch(), inputs);
    this.rows.set(finalise(kept));
    this.progress.set({ running: true, file: '', fileNo: 0, files: inputs.length, done: kept.filter((r) => r.page).length, pages: 0, startedAt: Date.now(), finishedAt: 0, cancelled: false });
    const lanes = this.lanes();
    while (this.decoders.length > lanes) { this.workers.pop()!.terminate(); this.decoders.pop(); } // fewer lanes: free their memory
    while (this.decoders.length < lanes) this.decoders.push(this.newDecoder());
    const jobs = this.jobs(inputs, kept); // an async generator queues concurrent next() calls, so lanes share it safely
    try { await Promise.all(this.decoders.map(async (decode) => { for await (const job of jobs) await this.process(job, decode); })); }
    finally {
      clearTimeout(this.saveTimer); this.saveTimer = 0; // 0, or the next run would never save
      // Give the barcode readers' memory back (hundreds of MB after a big batch): reviewing needs none of it.
      this.workers.forEach((w) => w.terminate()); this.workers = []; this.decoders = [];
      if (this.cancelled) saveBatch(this.rows(), inputs); else forgetBatch(); // finished: nothing left to carry on
      this.progress.update((s) => ({ ...s, running: false, finishedAt: Date.now(), cancelled: this.cancelled }));
    }
  }

  /** The unfinished batch a closed tab left behind, if any. */
  unfinished(): { pages: number; at: number } | null {
    const saved = loadBatch();
    return saved?.rows.length ? { pages: saved.rows.filter((r) => r.page).length, at: saved.at } : null;
  }

  forgetUnfinished(): void { forgetBatch(); }

  /** Stop after the pages being read right now; rows already read stay. */
  cancel(): void { this.cancelled = true; }

  /** Pages in file order. A PDF stays open until its last page is read, then it is freed. */
  private async *jobs(inputs: InputFile[], kept: StampRow[]): AsyncGenerator<Job> {
    const done = new Set(kept.map((r) => r.id));
    for (const [k, { file, path }] of inputs.entries()) {
      if (this.cancelled) return;
      this.files.set(path, file);
      this.progress.update((s) => ({ ...s, file: path, fileNo: k + 1 }));
      const base = { file: file.name, path, page: 0, pages: 0 }, seq = (k + 1) * 100_000; // ponytail: < 100,000 pages per PDF
      const mine = kept.filter((r) => r.path === path);
      if (mine.some((r) => !r.page)) continue; // the file itself failed last time: its Error row is kept
      if (mine.length && mine.length === mine[0].pages) { this.progress.update((s) => ({ ...s, pages: s.pages + mine.length })); continue; } // all read
      if (!/\.pdf$/i.test(file.name)) { yield { seq, base, error: 'Not a PDF' }; continue; }
      let task: ReturnType<typeof openPdf> | undefined, pdf: PDFDocumentProxy;
      try { task = openPdf(new Uint8Array(await file.arrayBuffer())); pdf = await task.promise; } catch (e) {
        await task?.destroy();
        yield { seq, base, error: (e as Error)?.name === 'PasswordException' ? 'Password-protected PDF' : `PDF could not be opened: ${(e as Error)?.message ?? e}` };
        continue;
      }
      const n = pdf.numPages;
      if (!n) { await task!.destroy(); continue; }
      this.progress.update((s) => ({ ...s, pages: s.pages + n }));
      let left = n - mine.length;
      const release = () => { if (--left === 0) void task!.destroy(); }; // frees the worker's copy of the PDF
      for (let p = 1; p <= n; p++) {
        if (this.cancelled) { // free the PDF once the pages already handed out are read; nobody reads the rest
          for (let q = p; q <= n; q++) if (!done.has(seq + q)) left--;
          if (!left) void task!.destroy();
          return;
        }
        if (done.has(seq + p)) continue; // read before the tab closed
        yield { seq: seq + p, base: { ...base, page: p, pages: n }, pdf, release };
      }
    }
  }

  private async process({ seq, base, pdf, release, error }: Job, decode: Decode): Promise<void> {
    if (this.cancelled) return release?.(); // handed out just before Cancel: not read
    if (error || !pdf) return this.add(seq, { ...base, status: 'Error', note: error ?? '' });
    try {
      const page = await pdf.getPage(base.page);
      try { this.add(seq, { ...base, ...(await readPage(page, decode, this.portal, (t) => STEP_LOG?.push({ path: base.path, page: base.page, ...t }), this.spots)) }); } finally { page.cleanup(); }
    } catch (e) {
      this.add(seq, { ...base, status: 'Error', note: `Page could not be read: ${e}` });
    } finally {
      release!();
      this.progress.update((s) => ({ ...s, done: s.done + 1 }));
    }
  }

  /** One PDF reader kept for every preview, loaded when a run starts. A new one per preview is downloaded from the site
   *  each time, so previews stopped working once the site could not be reached (server stopped, internet dropped). */
  private previewWorker?: PDFWorker;

  /** Render one page for the preview panel. */
  async preview(path: string, pageNo: number): Promise<ImageData | null> {
    const file = this.files.get(path);
    if (!file || !pageNo) return null;
    const task = openPdf(new Uint8Array(await file.arrayBuffer()), this.previewWorker ??= new PDFWorker());
    try { return await render(await (await task.promise).getPage(pageNo), 110); } finally { await task.destroy(); }
  }

  /** Pages finish out of order; seq (file, then page) keeps the list in file order and doubles as the row id. */
  private add(seq: number, r: Partial<StampRow> & Pick<StampRow, 'file' | 'path' | 'page' | 'pages' | 'status'>): void {
    const row: StampRow = { number: '', numberType: '', system: '', state: '', readFrom: '', note: '', newName: '', fields: {}, ...r, id: seq };
    this.rows.update((rows) => finalise([...rows, row].sort((a, b) => a.id - b.id)));
    if (!this.saveTimer) this.saveTimer = window.setTimeout(() => { this.saveTimer = 0; saveBatch(this.rows(), this.inputs); }, 1000);
  }
}
