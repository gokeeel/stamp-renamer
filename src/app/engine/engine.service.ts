import { computed, inject, Injectable, signal } from '@angular/core';
import { PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';
import { finalise, StampRow, StampType } from './batch';
import { BarcodeReaders } from './barcode-readers';
import { Cause, causeOf, ReaderStopped } from './errors';
import { HistoryService, lockName, PastScan, seenBefore } from './history.service';
import { Decode, openPdf, pdfText, Portal, QrSpots, readPage, render } from './page-reader';
import { loadPdfReader } from './pdf-reader';
import { SerialReader } from './serial-reader';
import { Batch, InputFile, planResume, savedLanes, saveLanes, signatureOf, SLOT, summarise } from './resume';
import { hasExtension, viaExtension } from './egras-extension';

export type { InputFile } from './resume';
/** fileNo = files opened so far; done / pages = pages finished / pages found so far. */
export interface Progress { running: boolean; paused: boolean; file: string; fileNo: number; files: number; done: number; pages: number; startedAt: number; finishedAt: number; cancelled: boolean }

/** One unit of work: a page to read, or a whole file that failed before its pages could be listed. */
interface Job { seq: number; base: Pick<StampRow, 'file' | 'path' | 'page' | 'pages'>; pdf?: PDFDocumentProxy; release?: () => void; error?: string; cause?: Cause }

/** A page still unread after this long means the PDF reader died without a word (the slowest real page takes about 30 s). */
const STUCK_MS = 4 * 60_000;
/** The list is saved this often while reading, so a closed tab loses a couple of seconds of work at most. */
const SAVE_MS = 2000;

/** Which step read each page, and each step's time: collected only when a test run sets window.stampSteps = [] first. */
const STEP_LOG = (globalThis as { stampSteps?: unknown[] }).stampSteps;

// Pages read at once: the person's choice (Memory use), else 2; a PC under 4 GB starts at 1.
// Chrome reports RAM rounded down and capped at 8 GB.
const RAM_GB = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 8;

/** Fails when the PDF reader has gone silent, instead of waiting for it forever. */
async function inTime<T>(work: Promise<T>, limit: () => number = () => STUCK_MS): Promise<T> {
  let timer = 0;
  const stuck = new Promise<never>((_, fail) => {
    timer = window.setTimeout(() => { if (limit() !== Infinity) fail(new ReaderStopped('The PDF reader stopped answering')); }, STUCK_MS);
  });
  try { return await Promise.race([work, stuck]); } finally { clearTimeout(timer); }
}

@Injectable({ providedIn: 'root' })
export class EngineService {
  readonly rows = signal<StampRow[]>([]);
  /** Pages read at once; the person picks it under Memory use. Takes effect from the next run. */
  readonly lanes = signal(savedLanes(RAM_GB < 4 ? 1 : 2));
  setLanes(n: number): void { saveLanes(n); this.lanes.set(n); }
  readonly progress = signal<Progress>({ running: false, paused: false, file: '', fileNo: 0, files: 0, done: 0, pages: 0, startedAt: 0, finishedAt: 0, cancelled: false });
  private cancelled = false;
  private pauseFlag = false;
  private pauseResolve: (() => void) | undefined;
  private readonly history = inject(HistoryService);
  /** The batch on screen, without its rows (those are `rows`). */
  private readonly batch = signal<Omit<Batch, 'rows'> | null>(null);
  private readonly whole = computed<Batch | null>(() => { const b = this.batch(); return b && { ...b, rows: this.rows() }; });
  /** The batch on screen as a History line: files left, failures, what Resume would read. */
  readonly summary = computed(() => { const b = this.whole(); return b && summarise(b); });
  /** OCR retry progress: 'idle' | 'loading' | '3 of 12 done' | 'done' */
  readonly ocrRetryStatus = signal('');
  readonly notice = signal('');
  /** Stamp numbers in past batches, read once when a run starts. */
  private past = new Map<string, PastScan[]>();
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

  /** Where QR codes sat on this run's pages so far, shared by every lane. */
  private spots = new QrSpots();
  /** Reads printed serial numbers (traditional paper) on this run's pages. */
  private serial = new SerialReader();

  /** Retry a "No stamp found" page using Tesseract OCR on the rendered image (skips QR decoding entirely).
   *  Reads black printed text — the certificate number printed below the QR on most scanned stamps. */
  async retryOcr(id: number): Promise<void> {
    const row = this.rows().find((r) => r.id === id);
    if (!row || row.status !== 'No stamp found' || !row.page) return;
    const file = this.files.get(row.path);
    if (!file) return this.notice.set('The file is no longer open in this tab. Resume with the folder to retry.');
    try {
      await loadPdfReader();
      const task = openPdf(new Uint8Array(await file.arrayBuffer()));
      const pdf = await task.promise;
      const page = await pdf.getPage(row.page);
      const image = await render(page, 300);
      page.cleanup();
      await task.destroy();
      const { number, issuedDate } = await this.serial.readCertNumber(image);
      if (number) {
        this.edit(id, (r) => ({ ...r, number, status: 'Check', readFrom: 'OCR retry',
          note: 'Read by OCR from printed text; compare with the stamp',
          fields: { ...r.fields, ...(issuedDate ? { issued: issuedDate } : {}) } }));
      } else {
        this.edit(id, (r) => ({ ...r, note: 'OCR retry: no number found in the printed text' }));
      }
    } catch (e) {
      this.notice.set(`OCR retry failed: ${(e as Error)?.message ?? e}`);
    }
  }

  /** Retry ALL "No stamp found" pages at once, with live progress shown in the UI. */
  async retryAllOcr(): Promise<void> {
    const ids = this.rows().filter((r) => r.status === 'No stamp found' && r.page).map((r) => r.id);
    if (!ids.length) return;
    this.ocrRetryStatus.set('Loading OCR engine…');
    let done = 0;
    const total = ids.length;
    for (const id of ids) {
      const row = this.rows().find((r) => r.id === id);
      if (!row) continue;
      this.ocrRetryStatus.set(`OCR: reading page ${row.page} of ${row.file} (${done + 1} of ${total})…`);
      await this.retryOcr(id);
      done++;
    }
    const found = done - this.rows().filter((r) => r.status === 'No stamp found' && r.note?.includes('OCR retry: no number')).length;
    this.ocrRetryStatus.set(`OCR done — ${found} of ${total} pages got a number`);
    setTimeout(() => this.ocrRetryStatus.set(''), 5000);
  }

  /** Drop a row (a page) from the results and every export, then re-run the batch rules: its duplicate twin is freed. */
  remove(id: number): void {
    const gone = this.rows().find((r) => r.id === id);
    if (gone) this.batch.update((b) => b && { ...b, removed: [...b.removed, { id, pages: gone.pages }] });
    this.rows.update((rows) => finalise(rows.filter((r) => r.id !== id)));
    this.saveSoon();
  }

  /** Apply a person's correction to one row, then re-run the batch rules (duplicates, names). */
  edit(id: number, change: (r: StampRow) => StampRow): void {
    this.rows.update((rows) => finalise(rows.map((r) => (r.id === id ? this.withSeen(change(r)) : r))));
    this.saveSoon();
  }

  private withSeen(r: StampRow): StampRow {
    return { ...r, seen: seenBefore(this.past, r, this.files.get(r.path)?.size ?? 0) };
  }

  /** Reads a new batch from the start. */
  async start(name: string, inputs: InputFile[], type: StampType = 'auto'): Promise<void> {
    const files = inputs.map(({ path, file }) => ({ path, size: file.size })), signature = signatureOf(files), at = Date.now();
    const batch: Batch = { id: crypto.randomUUID(), name, type, at, updatedAt: at, took: 0, signature, files, removed: [], rows: [],
      runAgain: this.history.batches().some((b) => b.signature === signature) };
    await this.run(batch, new Map(inputs.map((i) => [i.path, i.file])));
  }

  /** Can the batch on screen carry on with the files this tab still holds? Not when one of them was moved or changed. */
  canResumeHere(): boolean {
    const b = this.whole();
    if (!b || b.rows.some((r) => r.cause === 'moved')) return false;
    const plan = planResume(b, this.held());
    return plan.work && !plan.missing;
  }
  private held = (): InputFile[] => [...this.files].map(([path, file]) => ({ path, file }));

  /** Reads only what failed or was never read, and adds it to the same batch. No files given: the ones this tab still holds. */
  async resume(id: string, chosen?: InputFile[]): Promise<void> {
    if (this.progress().running) return;
    this.notice.set('');
    const batch = this.whole()?.id === id ? this.whole()! : await this.history.get(id);
    if (!batch) return this.notice.set('This batch is no longer in the history.');
    const plan = planResume(batch, chosen ?? this.held());
    if (!plan.files.size) return this.notice.set(`None of those files belong to ${batch.name}. Choose the folder it was read from.`);
    if (!plan.work) return this.notice.set(`Nothing in those files needs reading again for ${batch.name}. Fixed files must replace the old ones under the same name.`);
    const some = (n: number) => `${n} file${n > 1 ? 's' : ''}`;
    const notes = [plan.missing ? `${some(plan.missing)} of this batch still to be read ${plan.missing > 1 ? 'were' : 'was'} not among those chosen, or changed since.` : '',
      chosen && plan.extra ? `${some(plan.extra)} chosen but not part of this batch: not read. Start a new batch for ${plan.extra > 1 ? 'them' : 'it'}.` : ''].filter(Boolean).join(' ');
    // Chosen again from disk, the other files come too, so preview and ZIP work for the whole batch.
    await this.run({ ...batch, files: plan.batchFiles, rows: plan.kept }, plan.files, notes);
  }

  private async run(batch: Batch, files: Map<string, File>, notes = ''): Promise<void> {
    if (this.progress().running) return;
    const idle = this.progress();
    this.notice.set('');
    this.cancelled = false;
    this.progress.set({ running: true, paused: false, file: 'Getting the reader ready…', fileNo: 0, files: batch.files.length, done: 0, pages: 0, startedAt: Date.now() - (batch.took ?? 0), finishedAt: 0, cancelled: false });
    const readers = new BarcodeReaders();
    this.serial = new SerialReader();
    this.pauseFlag = false;
    this.pauseResolve = undefined;
    let lanes: Decode[];
    try {
      // Everything reading needs is in memory before the first page, so an internet cut later cannot stop the batch.
      await loadPdfReader();
      lanes = await readers.lanes(this.lanes());
      void import('../export/zip').catch(() => {}); // so is the ZIP maker, for exporting afterwards
    } catch {
      readers.close();
      this.progress.set({ ...idle, running: false });
      return this.notice.set('The reader could not be downloaded, so nothing was read. Check the internet connection and try again.');
    }
    let began = false;
    const read = async () => {
      began = true;
      clearTimeout(this.saveTimer); this.saveTimer = 0;
      if (this.whole() && this.batch()!.id !== batch.id) await this.saveNow(); // the batch being replaced: its last corrections
      await this.history.begin(batch.id);
      this.past = await this.history.pastNumbers(batch.id);
      this.spots = new QrSpots(); // QR positions are learned per batch: a new batch may be another vendor's layout
      const { rows, ...rest } = batch;
      this.files.clear();
      files.forEach((file, path) => this.files.set(path, file));
      this.batch.set(rest);
      this.rows.set(finalise(rows));
      this.notice.set(notes);
      this.progress.update((s) => ({ ...s, file: '', done: rows.filter((r) => r.page).length }));
      await this.saveNow(); // at once, so even a tab closed in the first seconds is offered for Resume
      const jobs = this.jobs(batch); // an async generator queues concurrent next() calls, so lanes share it safely
      await Promise.all(lanes.map(async (decode) => { for await (const job of jobs) await this.process(job, decode); }));
    };
    try {
      // The lock marks the batch as being read, so a second tab cannot resume it at the same time.
      if (navigator.locks) await navigator.locks.request(lockName(batch.id), { ifAvailable: true }, async (lock) => {
        if (lock) await read(); else this.notice.set(`${batch.name} is being read in another tab.`);
      });
      else await read();
    } finally {
      readers.close(); // reviewing needs none of their memory
      this.serial.close();
      const now = Date.now();
      if (began) this.keepTime(now);
      this.progress.update((s) => (began ? { ...s, running: false, paused: false, finishedAt: now, cancelled: this.cancelled } : { ...idle, running: false, paused: false }));
      await this.saveNow();
      void this.history.refresh();
    }
  }

  /** The time taken so far, kept with the batch. Stays unknown for a batch first read before it was kept. */
  private keepTime(now = Date.now()): void {
    this.batch.update((b) => (b?.took === undefined ? b : { ...b, took: now - this.progress().startedAt }));
  }

  private saveSoon(): void {
    if (!this.saveTimer) this.saveTimer = window.setTimeout(() => void this.saveNow(), SAVE_MS);
  }
  /** Saves the batch on screen; also called again once the person has made room for it. */
  async saveNow(): Promise<void> {
    clearTimeout(this.saveTimer); this.saveTimer = 0;
    const b = this.whole();
    if (b) await this.history.save({ ...b, updatedAt: Date.now() });
  }

  /** Stop after the pages being read right now; rows already read stay. */
  cancel(): void { this.cancelled = true; this.pauseFlag = false; this._pausedAt = undefined; this.pauseResolve?.(); }

  /** Pause after the current in-flight pages finish; call resumeProcessing() to continue. */
  pause(): void {
    if (!this.progress().running || this.pauseFlag) return;
    this.pauseFlag = true;
    this._pausedAt = Date.now();
    this.progress.update((s) => ({ ...s, paused: true }));
  }
  private _pausedAt: number | undefined;

  /** Resume after a pause. */
  resumeProcessing(): void {
    if (!this.pauseFlag) return;
    this.pauseFlag = false;
    // Shift startedAt forward by however long we were paused, so elapsed/totalTime only count active time.
    const pausedFor = Date.now() - (this._pausedAt ?? Date.now());
    this.progress.update((s) => ({ ...s, paused: false, startedAt: s.startedAt + pausedFor }));
    this._pausedAt = undefined;
    const resolve = this.pauseResolve;
    this.pauseResolve = undefined;
    resolve?.();
  }

  /** Pages in file order. A PDF stays open until its last page is read, then it is freed. */
  private async *jobs(batch: Batch): AsyncGenerator<Job> {
    const done = new Set([...batch.rows.map((r) => r.id), ...batch.removed.map((r) => r.id)]);
    const known = new Map<string, { n: number; pages: number }>(); // pages settled so far, per file
    for (const { id, page, path, pages } of [...batch.rows, ...batch.removed.map((r) => ({ ...r, page: r.id % SLOT, path: batch.files[Math.floor(r.id / SLOT) - 1].path }))]) {
      if (!page) { done.add(id); continue; }
      const k = known.get(path) ?? { n: 0, pages };
      k.n++; known.set(path, k);
    }
    for (const [k, { path }] of batch.files.entries()) {
      if (this.cancelled) return;
      const file = this.files.get(path), mine = known.get(path), seq = (k + 1) * SLOT;
      this.progress.update((s) => ({ ...s, file: path, fileNo: k + 1 }));
      if (done.has(seq)) continue; // the file itself failed and trying again would not help: its Error row is kept
      if (mine && (mine.n >= mine.pages || !file)) { this.progress.update((s) => ({ ...s, pages: s.pages + mine.n })); continue; }
      if (!file) continue; // not chosen this time: still to be read
      const base = { file: file.name, path, page: 0, pages: 0 };
      if (!/\.pdf$/i.test(file.name)) { yield { seq, base, error: 'Not a PDF', cause: 'notpdf' }; continue; }
      await this.history.room();
      let task: ReturnType<typeof openPdf> | undefined, pdf: PDFDocumentProxy;
      try {
        task = openPdf(new Uint8Array(await file.arrayBuffer()));
        pdf = await inTime(task.promise);
        if (!pdf.numPages) throw new Error('it has no pages');
      } catch (e) {
        void task?.destroy().catch(() => {});
        const cause = causeOf(e);
        yield { seq, base, cause, error: cause === 'locked' ? 'Password-protected PDF' : `PDF could not be opened: ${(e as Error)?.message ?? e}` };
        continue;
      }
      const n = pdf.numPages;
      this.progress.update((s) => ({ ...s, pages: s.pages + n }));
      let left = 0;
      for (let p = 1; p <= n; p++) if (!done.has(seq + p)) left++;
      const release = () => { if (--left === 0) void task!.destroy(); }; // frees the worker's copy of the PDF
      for (let p = 1; p <= n; p++) {
        if (this.cancelled) { // free the PDF once the pages already handed out are read; nobody reads the rest
          for (let q = p; q <= n; q++) if (!done.has(seq + q)) left--;
          if (!left) void task!.destroy();
          return;
        }
        if (done.has(seq + p)) continue; // read before, or removed by a person
        yield { seq: seq + p, base: { ...base, page: p, pages: n }, pdf, release };
        // Check cancel AFTER the yield resumes (lane finished that page and asked for the next):
        // this stops handing out more pages immediately instead of waiting for the next file boundary.
        if (this.cancelled) {
          for (let q = p + 1; q <= n; q++) if (!done.has(seq + q)) left--;
          if (!left) void task!.destroy();
          return;
        }
        // Pause: wait here until resume() is called.
        if (this.pauseFlag) await new Promise<void>((resolve) => { this.pauseResolve = resolve; });
      }
    }
  }

  private async process({ seq, base, pdf, release, error, cause }: Job, decode: Decode): Promise<void> {
    await this.history.room(); // storage full: wait here until the person has decided
    if (this.cancelled) return release?.(); // handed out just before Cancel: not read
    if (error || !pdf) return this.add(seq, { ...base, status: 'Error', note: error ?? '', cause });
    try {
      for (let again = false; ; again = true) {
        try { this.add(seq, { ...base, ...await this.readOne(pdf, base, decode) }); break; }
        catch (e) {
          if (!again && e instanceof ReaderStopped && !this.cancelled) continue; // a fresh reader takes over: the page gets a second try
          this.add(seq, { ...base, status: 'Error', note: `Page could not be read: ${(e as Error)?.message ?? e}`, cause: causeOf(e) });
          break;
        }
      }
    } finally {
      release!();
      this.progress.update((s) => ({ ...s, done: s.done + 1 }));
    }
  }

  private async readOne(pdf: PDFDocumentProxy, base: Job['base'], decode: Decode) {
    const page = await inTime(pdf.getPage(base.page));
    // A Haryana page waits its turn for the government site, however long that takes: no time limit for it.
    let limit = STUCK_MS;
    const portal: Portal = (link) => { limit = Infinity; return this.portal(link); };
    try {
      return await inTime(readPage(page, decode, portal, (t) => STEP_LOG?.push({ path: base.path, page: base.page, ...t }), this.spots, this.batch()?.type, this.serial.read), () => limit);
    } finally { page.cleanup(); }
  }

  /** One PDF reader kept for every preview, loaded when a run starts. A new one per preview is downloaded from the site
   *  each time, so previews stopped working once the site could not be reached (server stopped, internet dropped). */
  private previewWorker?: PDFWorker;

  /** Render one page for the preview panel. */
  async preview(path: string, pageNo: number): Promise<ImageData | null> {
    const file = this.files.get(path);
    if (!file || !pageNo) return null;
    await loadPdfReader();
    const task = openPdf(new Uint8Array(await file.arrayBuffer()), this.previewWorker ??= new PDFWorker());
    try { return await render(await (await task.promise).getPage(pageNo), 110); } finally { await task.destroy(); }
  }

  /** Pages finish out of order; seq (file, then page) keeps the list in file order and doubles as the row id. */
  private add(seq: number, r: Partial<StampRow> & Pick<StampRow, 'file' | 'path' | 'page' | 'pages' | 'status'>): void {
    const row: StampRow = { number: '', numberType: '', system: '', state: '', readFrom: '', note: '', newName: '', fields: {}, ...r, id: seq };
    this.rows.update((rows) => finalise([...rows, this.withSeen(row)].sort((a, b) => a.id - b.id)));
    this.keepTime();
    this.saveSoon();
  }
}
