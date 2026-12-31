import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { EngineService, InputFile } from './engine/engine.service';
import { HistoryService } from './engine/history.service';
import { signatureOf, Summary, unfinished } from './engine/resume';
import { ErrorPanel } from './ui/error-panel';
import { HistoryView, saveHistoryCsv } from './ui/history-view';
import { cleanNumber, confirmNumber, editNumber, hasStatus, SEEN, StampRow, StampType, whyCounts } from './engine/batch';
import { download, fromDrop, fromInput, isClutter } from './files';
import { NumberEdit, StampTable } from './ui/stamp-table';
import { Odometer } from './ui/odometer';
import { Theme, wipeTo } from './ui/theme';
import { SheetView } from './ui/sheet-view';
import { toCsv } from './export/csv';
import { removeOld } from './export/page-store';
import { fileText, vendorCheck } from './engine/vendor';

@Component({
  selector: 'app-root',
  imports: [StampTable, SheetView, DatePipe, Odometer, ErrorPanel, HistoryView],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly engine = inject(EngineService);
  protected readonly history = inject(HistoryService);
  protected readonly tab = signal<'batch' | 'history'>('batch');
  protected readonly rows = this.engine.rows;
  protected readonly progress = this.engine.progress;
  protected readonly view = signal<'table' | 'sheet'>('table');
  /** The table's status filter; a count card sets it (clicking the same card again, or Pages read, shows all). */
  protected readonly statusFilter = signal('');
  protected filterBy(status: string) {
    this.statusFilter.set(this.statusFilter() === status ? '' : status);
    setTimeout(() => document.querySelector('.details')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
  /** The pages the card filter leaves: what Sheet view shows and what Export writes. */
  protected readonly shownRows = computed(() => { const s = this.statusFilter(); return s ? this.rows().filter((r) => hasStatus(r, s)) : this.rows(); });
  protected readonly filterLabel = computed(() => this.tiles().find((t) => t.status && t.status === this.statusFilter())?.label ?? '');
  /** Memory use stops: green while it's light on RAM, violet in the middle, amber at the heavy end. */
  protected readonly memStops = [
    { n: 1, tag: '1p', label: 'Low', c: '#10b981', text: 'Low: 1 page at a time, about 0.7 GB, slowest' },
    { n: 2, tag: '2p', label: 'Normal', c: '#8b5cf6', text: 'Normal: 2 pages at a time, about 1.3 GB' },
    { n: 4, tag: '4p', label: 'High', c: '#f59e0b', text: 'High: 4 pages at a time, about 2.1 GB' },
  ];
  protected readonly memAt = computed(() => Math.max(0, this.memStops.findIndex((s) => s.n === this.engine.lanes())));
  /** Set before the app starts (main.ts); the toggle spreads the other theme from itself like ink. */
  protected readonly theme = signal<Theme>(document.documentElement.dataset['bsTheme'] === 'dark' ? 'dark' : 'light');
  protected toggleTheme(e: MouseEvent) {
    const next: Theme = this.theme() === 'dark' ? 'light' : 'dark', b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    wipeTo(next, b.left + b.width / 2, b.top + b.height / 2);
    this.theme.set(next);
  }
  protected readonly exportOpen = signal(false);
  protected readonly exporting = signal('');
  protected readonly dragging = signal(false);
  protected readonly whys = computed(() => whyCounts(this.rows()));
  protected readonly batchName = signal('stamps');
  /** For the next new batch only: it goes back to Auto once that batch starts, so it is never left on by mistake. */
  protected readonly stampType = signal<StampType>('auto');
  protected readonly preview = signal<StampRow | null>(null);
  /** Why the page could not be shown, instead of a silent blank or the page before it. */
  protected readonly previewError = signal('');
  protected readonly zoom = signal(1);
  /** The newest batch that was cut short, offered when the page opens and nothing is on screen yet. */
  protected readonly unfinished = computed(() => (this.rows().length || this.progress().running || this.offerClosed() ? undefined
    : this.history.batches().find((b) => unfinished(b) && !this.history.running().has(b.id))));
  protected readonly offerClosed = signal(false);
  /** A question in the middle of the page: choose the batch's files again, or carry on with a folder already half read. */
  protected readonly ask = signal<{ kind: 'pick'; batch: Summary } | { kind: 'again'; batch: Summary; files: InputFile[] } | null>(null);
  /** Storage full: the history CSV has been saved, so the old batches may be cleared. */
  protected readonly historySaved = signal(false);
  protected readonly stillFull = signal(false);
  /** PDFs this tab does not hold (a batch resumed with only some of its files): they cannot go into the ZIP. */
  protected readonly notInZip = computed(() => (this.exportOpen() ? new Set(this.shownRows().filter((r) => r.newName && !this.engine.files.has(r.path)).map((r) => r.path)).size : 0));
  /** Review mode: the pages that need a person, fixed when it starts so a corrected page does not shift the list. */
  protected readonly review = signal<number[]>([]);
  protected readonly reviewAt = signal(0);
  /** Every page a person should look at: anything not cleanly renamed (Check, Duplicate, No stamp found, Error). */
  protected readonly toReview = computed(() => this.rows().filter((r) => r.status !== 'Renamed'));
  /** After a run the drop area folds into one line, so the counts and the table sit higher; reopened on request. */
  protected readonly dropOpen = signal(false);
  protected readonly collapsed = computed(() => !!this.rows().length && !this.progress().running && !this.dropOpen());
  /** The vendor's list (any PDF, Excel, CSV or text file); compared live with the scanned numbers. Kept only in this page. */
  protected readonly vendorList = signal<{ name: string; text: string } | null>(null);
  protected readonly vendorError = signal('');
  protected readonly vendorDetails = signal(false);
  protected readonly vendor = computed(() => { const v = this.vendorList(); return v ? vendorCheck(v.text, this.rows().map((r) => r.number)) : null; });
  /** Files picked but not yet started — shown with a Start button, so the person chooses when processing begins. */
  protected readonly staged = signal<InputFile[]>([]);
  private readonly reviewBox = viewChild<ElementRef<HTMLInputElement>>('reviewBox');
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('previewCanvas');
  private readonly exportBox = viewChild<ElementRef<HTMLElement>>('exportBox');
  private readonly now = signal(Date.now());

  protected readonly tiles = computed(() => {
    const rows = this.rows(), n = (s: string) => rows.filter((r) => hasStatus(r, s)).length;
    return [
      { label: 'Pages read', value: rows.filter((r) => r.page).length, icon: 'bx-file', tone: '', status: '' },
      { label: 'Renamed', value: n('Renamed'), icon: 'bx-check-circle', tone: 'ok', status: 'Renamed' },
      { label: 'Duplicates', value: n('Duplicate'), icon: 'bx-copy', tone: 'warn', status: 'Duplicate' },
      { label: 'To check', value: n('Check'), icon: 'bx-error', tone: 'warn', status: 'Check' },
      { label: 'No stamp found', value: n('No stamp found'), icon: 'bx-search-alt', tone: 'warn', status: 'No stamp found' },
      { label: 'Errors', value: n('Error'), icon: 'bx-x-circle', tone: 'bad', status: 'Error' },
      { label: SEEN, value: n(SEEN), icon: 'bx-history', tone: 'warn', status: SEEN },
    ];
  });
  protected readonly elapsed = computed(() => {
    const s = Math.max(0, Math.round((this.now() - this.progress().startedAt) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });
  protected readonly totalTime = computed(() => {
    const { startedAt, finishedAt } = this.progress(), s = Math.max(0, Math.round((finishedAt - startedAt) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });
  protected readonly percent = computed(() => {
    const p = this.progress();
    return p.files && p.pages ? Math.round((p.done / p.pages) * (p.fileNo / p.files) * 100) : 0; // share of pages found so far x share of files opened
  });

  constructor() {
    setInterval(() => {
      const p = this.progress();
      if (p.running && !p.paused) this.now.set(Date.now());
      else if (!p.running && this.cancelling()) this.cancelling.set(false);
    }, 1000);
    void removeOld();
  }

  @HostListener('window:beforeunload', ['$event'])
  /** Refresh or close while results are on screen: the browser asks first (results live only in this tab). */
  protected warnIfRunning(e: BeforeUnloadEvent) {
    if (this.progress().running || this.rows().length) { e.preventDefault(); e.returnValue = ''; }
  }

  /** A click outside the Export menu closes it; so does Escape. */
  @HostListener('document:click', ['$event'])
  protected closeMenu(e: MouseEvent) {
    if (!this.exportBox()?.nativeElement.contains(e.target as Node)) this.exportOpen.set(false);
    // Every button pulses once when pressed, so the choice visibly registers.
    const b = (e.target as Element).closest?.('.btn') as HTMLElement | null;
    if (b) { b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse'); b.addEventListener('animationend', () => b.classList.remove('pulse'), { once: true }); }
  }
  protected readonly cleanNumber = cleanNumber;
  @HostListener('document:keydown.escape')
  protected closeOnEscape() { this.exportOpen.set(false); this.ask.set(null); }

  protected async onDrop(e: DragEvent) {
    e.preventDefault();
    this.dragging.set(false);
    if (e.dataTransfer) this.start(await fromDrop(e.dataTransfer.items), true);
  }

  /** The browser itself asks before reading a chosen folder; picked files and drops get the same check from us. */
  protected onPick(input: HTMLInputElement) {
    if (input.files?.length) this.start(fromInput(input.files), !input.webkitdirectory);
    input.value = ''; // picking the same folder again must fire change
  }

  private start(inputs: InputFile[], ask: boolean) {
    this.dropOpen.set(false);
    const files = inputs.filter((i) => !isClutter(i.path)).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    if (!files.length || this.progress().running) return;
    if (ask && !confirm(`Read ${files.length} file${files.length > 1 ? 's' : ''} on this computer? Nothing is uploaded.`)) return;
    // Stage the files; the Start button triggers actual processing.
    this.staged.set(files);
  }

  /** Start processing the staged files. */
  protected startStaged() {
    const files = this.staged();
    if (!files.length || this.progress().running) return;
    this.staged.set([]);
    // Check if there's an unfinished batch for these files.
    const signature = signatureOf(files.map(({ path, file }) => ({ path, size: file.size })));
    const half = this.history.batches().find((b) => b.signature === signature && unfinished(b));
    if (half) return this.ask.set({ kind: 'again', batch: half, files });
    this.read(files);
  }

  protected read(files: InputFile[]) {
    const folder = files[0].path.includes('/') ? files[0].path.split('/')[0] : '';
    this.beginRun(folder || 'stamps');
    // Single files have no folder to be known by in History, so the first file names them.
    void this.engine.start(folder || files[0].file.name.replace(/\.pdf$/i, '') + (files.length > 1 ? ` + ${files.length - 1} more` : ''), files, this.stampType());
    this.stampType.set('auto');
  }

  private beginRun(name: string) {
    this.ask.set(null);
    this.batchName.set(name);
    this.closePreview();
    this.statusFilter.set('');
    this.tab.set('batch');
  }

  /** Resume: at once when this tab still holds the files, else after the person has chosen them again (browsers do not
   *  let a page reopen a folder by itself once the tab was closed). */
  protected resume(batch: Summary) {
    if (this.progress().running) return this.engine.notice.set('Another batch is being read. Resume this one when it has finished.');
    if (this.engine.summary()?.id === batch.id && this.engine.canResumeHere()) this.resumeWith(batch);
    else this.ask.set({ kind: 'pick', batch });
  }

  protected retryOcr(id: number) { void this.engine.retryOcr(id); }

  protected retryAllOcr() { void this.engine.retryAllOcr(); }

  /** Force all 'Check' pages to 'Renamed'. The cert number is already read; this just accepts it. */
  protected renameAllCheck() {
    for (const row of this.rows()) {
      if (row.status === 'Check' && row.number) {
        this.engine.edit(row.id, confirmNumber);
      }
    }
    void this.engine.saveNow();
  }

  protected pause() { this.engine.pause(); }
  protected resumeProcessing() { this.engine.resumeProcessing(); }

  protected readonly cancelling = signal(false);
  protected cancelRun() {
    this.cancelling.set(true);
    this.engine.cancel();
  }

  protected resumeWith(batch: Summary, files?: InputFile[]) {
    this.beginRun(batch.folder ? batch.name : 'stamps');
    void this.engine.resume(batch.id, files?.filter((i) => !isClutter(i.path)));
  }

  protected onPickAgain(input: HTMLInputElement) {
    const a = this.ask(), files = input.files?.length ? fromInput(input.files) : [];
    input.value = '';
    if (a && files.length) this.resumeWith(a.batch, files);
  }

  // --- Storage full: nothing goes on until the history is saved and cleared ---
  protected async saveHistory() { await saveHistoryCsv(this.history); this.historySaved.set(true); }
  protected async clearHistory() {
    const keep = this.engine.summary()?.id;
    await this.history.remove(this.history.batches().filter((b) => b.id !== keep && !this.history.running().has(b.id)).map((b) => b.id));
    let room = await this.history.spaceMade();
    if (room) { await this.engine.saveNow(); room = !this.history.full(); } // a browser may promise space that a full disk does not have
    this.stillFull.set(!room);
    if (room) this.historySaved.set(false);
  }
  protected async goOnUnsaved() {
    const id = this.engine.summary()?.id;
    if (id) await this.history.goOnUnsaved(id);
    this.historySaved.set(false); this.stillFull.set(false);
  }

  protected async export(kind: 'csv' | 'zip') {
    this.exportOpen.set(false);
    this.exporting.set(kind.toUpperCase());
    if (this.engine.notice().includes(' was not made. ')) this.engine.notice.set(''); // the message of an earlier try
    // e.g. "Scans 12 Dec - stamp list - 2026-12-20", or "… - duplicate only - …" when a card filter is on
    const rows = this.shownRows(), only = this.statusFilter() ? ` - ${this.statusFilter().toLowerCase()} only` : '';
    const name = `${this.batchName()} - stamp list${only} - ${new Date().toISOString().slice(0, 10)}`;
    try {
      if (kind === 'csv') download(new Blob([toCsv(rows)], { type: 'text/csv' }), `${name}.csv`);
      if (kind === 'zip') {
        const { toZip } = await import('./export/zip');
        download(await toZip(rows, this.engine.files, (n, all) => this.exporting.set(`ZIP ${Math.floor((n / all) * 100)}%`)), `${name}.zip`);
      }
    } catch (e) {
      this.engine.notice.set(`The ${kind.toUpperCase()} was not made. ${(e as Error)?.message ?? e}`);
    } finally {
      this.exporting.set('');
      void removeOld(); // comes back for this ZIP's pages once it has been saved
    }
  }

  protected startReview() {
    this.review.set(this.toReview().map((r) => r.id));
    this.goTo(0);
  }

  /** Enter: a new number is saved; the same number means a person checked it (Check becomes Renamed). Skip leaves the page as it is. */
  protected reviewSave(value: string, skip = false) {
    const r = this.preview(), v = value.trim();
    if (r && !skip && v && v !== r.number) this.editNumber({ id: r.id, number: v });
    else if (r && !skip && v) this.engine.edit(r.id, confirmNumber);
    this.goTo(this.reviewAt() + 1);
  }

  /** In review: drop this page from the batch (e.g. the second copy of a duplicate) and go on. */
  protected reviewRemove() {
    const r = this.preview();
    if (r) this.engine.remove(r.id);
    this.goTo(this.reviewAt() + 1);
  }

  protected closePreview() { this.preview.set(null); this.review.set([]); }

  private goTo(at: number) {
    const r = this.rows().find((x) => x.id === this.review()[at]);
    if (!r) return this.closePreview(); // past the last page (or it was removed): review done
    this.reviewAt.set(at);
    void this.showPreview(r);
    // Write this page's number into the box every time: a [value] binding skips the update when two pages in a row
    // have the same number (e.g. both empty), and the last page's typing would then be saved onto this one.
    setTimeout(() => { const box = this.reviewBox()?.nativeElement; if (box) { box.value = r.number; box.select(); } });
  }

  protected async pickVendor(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ''; // the same file again must fire change
    if (!file) return;
    try { this.vendorList.set({ name: file.name, text: await fileText(file) }); this.vendorError.set(''); }
    catch (e) { this.vendorList.set(null); this.vendorError.set((e as Error).message); }
  }

  protected editNumber({ id, number }: NumberEdit) { this.engine.edit(id, (r) => editNumber(r, number)); }

  protected zoomBy(step: number) { this.zoom.update((z) => Math.min(4, Math.max(0.5, +(z + step).toFixed(2)))); }

  /** Ctrl + wheel (and a trackpad pinch, which the browser sends as one) zooms the certificate, not the page. */
  protected onWheel(e: WheelEvent) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    this.zoomBy(e.deltaY < 0 ? 0.25 : -0.25);
  }

  protected async showPreview(r: StampRow) {
    this.preview.set(r);
    this.zoom.set(1);
    this.previewError.set('');
    const old = this.canvas()?.nativeElement;
    if (old) old.width = old.width; // clear the page shown before: it must never sit under this one's number
    let img: ImageData | null;
    try { img = await this.engine.preview(r.path, r.page); }
    catch (e) {
      if (this.preview() !== r) return;
      const gone = ['NotReadableError', 'NotFoundError'].includes((e as Error)?.name);
      this.previewError.set(gone ? 'This file was moved, renamed or changed after it was read, so the browser can no longer open it. Put it back, or choose the folder again.'
        : `This page could not be shown: ${(e as Error)?.message ?? e}`);
      return;
    }
    const c = this.canvas()?.nativeElement;
    if (!img || !c || this.preview() !== r) return;
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(img, 0, 0);
  }
}
