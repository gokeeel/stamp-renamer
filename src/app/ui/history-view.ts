import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { EngineService } from '../engine/engine.service';
import { Hit, HistoryService, KEEP_DAYS } from '../engine/history.service';
import { Batch, stateOf, Summary, unfinished } from '../engine/resume';
import { StampRow } from '../engine/batch';
import { toCsv } from '../export/csv';
import { download } from '../files';
import { ErrorPanel } from './error-panel';
import { StampTable } from './stamp-table';

/** Past batches on this computer: the list, search across all of them, and one batch opened to look at (view only). */
@Component({
  selector: 'app-history-view',
  imports: [DatePipe, ErrorPanel, StampTable],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (history.problem()) { <div class="notice small mb-3"><i class="bx bx-error"></i> {{ history.problem() }}</div> }

    @if (opened(); as o) {
      <section class="card-doqfy p-3">
        <div class="d-flex align-items-center gap-2 flex-wrap mb-3">
          <button class="btn btn-outline-primary" (click)="opened.set(null)"><i class="bx bx-arrow-back"></i> Back</button>
          <div class="me-auto"><h2 class="h6 fw-semibold mb-0">{{ o.line.name }}</h2>
            <div class="small text-muted">{{ o.line.at | date: 'd MMM y, h:mm a' }} · {{ o.line.pages }} pages · {{ o.line.renamed }} renamed · view only</div></div>
          <button class="btn btn-primary" (click)="csv(o.line)"><i class="bx bx-download"></i> CSV</button>
        </div>
        @if ((o.line.errors || o.line.filesLeft) && !isRunning(o.line)) {
          <app-error-panel class="d-block mb-3" [batch]="o.line" [rows]="o.batch.rows" (resume)="resume.emit(o.line)" />
        }
        <app-stamp-table [rows]="o.batch.rows" [viewOnly]="true" [find]="o.find" />
      </section>
    } @else {
      <section class="cards mb-3">
        @for (c of cards(); track c.label) {
          <div class="card-doqfy stat" [attr.data-tone]="c.value ? c.tone : ''"><div><div class="num">{{ c.value.toLocaleString('en-IN') }}</div><div class="lbl">{{ c.label }}</div></div><i class="bx {{ c.icon }}"></i></div>
        }
      </section>

      <section class="card-doqfy p-3">
        <div class="d-flex align-items-center gap-2 flex-wrap mb-3">
          <div class="me-auto"><h2 class="h6 fw-semibold mb-0">Past batches</h2>
            <div class="small text-muted">Kept on this computer for {{ days }} days. The lists only, not the PDFs.</div></div>
          <div class="search"><i class="bx bx-search"></i>
            <input #q class="form-control" placeholder="Search stamp number, party or file" [value]="query()" (input)="search(q.value)" aria-label="Search all past batches" /></div>
          <button class="btn btn-outline-primary" (click)="saveAll()" [disabled]="!history.batches().length || busy()"><i class="bx bx-download"></i> {{ busy() ? 'Preparing…' : 'All as CSV' }}</button>
          <button class="btn btn-outline-danger" (click)="clearAll()" [disabled]="!history.batches().length">Clear all</button>
          <label class="switch small" title="When off, new batches are not saved">
            <input type="checkbox" role="switch" [checked]="history.on()" (change)="toggle($event)" /><span class="knob"></span> History {{ history.on() ? 'on' : 'off' }}</label>
        </div>

        @if (query().trim().length >= 3) {
          <div class="small text-muted mb-2">{{ searching() ? 'Searching…' : hits().length ? hits().length + (hits().length === 200 ? ' or more' : '') + ' pages found' : 'No page matches. Try part of the number.' }}</div>
          @if (hits().length) {
            <div class="wrap"><table class="table table-hover align-middle mb-0">
              <thead><tr><th>Number</th><th>File</th><th>Page</th><th>First party</th><th>Batch</th><th>Read on</th><th>Status</th><th></th></tr></thead>
              <tbody>@for (h of hits(); track $index) {
                <tr><td class="mono">{{ h.row.number || '—' }}</td><td class="file" [title]="h.row.path">{{ h.row.path }}</td><td>{{ h.row.page || '' }}</td>
                  <td class="file" [title]="party(h.row)">{{ party(h.row) }}</td><td class="fw-medium">{{ h.batch.name }}</td><td class="nowrap">{{ h.batch.at | date: 'd MMM, h:mm a' }}</td>
                  <td><span class="badge-status badge-{{ h.row.status.replaceAll(' ', '-') }}">{{ h.row.status }}</span></td>
                  <td class="text-end"><button class="btn btn-sm btn-outline-primary" (click)="view(h.batch, h.row.number || h.row.path)">View</button></td></tr>
              }</tbody></table></div>
          }
        } @else if (history.batches().length) {
          <div class="wrap"><table class="table table-hover align-middle mb-0">
            <thead><tr><th>Folder</th><th>Date</th><th>Pages</th><th>Renamed</th><th>Errors</th><th>Files left</th><th>Status</th><th class="text-end">Action</th></tr></thead>
            <tbody>@for (b of history.batches(); track b.id) {
              <tr><td class="fw-medium">{{ b.name }} @if (b.type === 'telangana') { <span class="again">Telangana</span> } @if (b.runAgain) { <span class="again">Run again</span> }</td>
                <td class="nowrap">{{ b.at | date: 'd MMM, h:mm a' }}</td><td>{{ b.pages.toLocaleString('en-IN') }}</td><td>{{ b.renamed.toLocaleString('en-IN') }}</td>
                <td [class.bad]="b.errors">{{ b.errors }}</td><td [class.bad]="b.filesLeft">{{ b.filesLeft ? b.filesLeft + ' of ' + b.files : 0 }}</td>
                <td>@if (isRunning(b)) { <span class="badge-status badge-No-stamp-found">Reading now</span> }
                  @else { <span class="badge-status" [class]="tone(b)">{{ state(b) }}</span> }</td>
                <td class="text-end nowrap">
                  @if (canCarryOn(b) && !isRunning(b)) { <button class="btn btn-sm btn-primary" (click)="resume.emit(b)"><i class="bx bx-play"></i> Resume</button> }
                  <button class="btn btn-sm btn-outline-primary" (click)="view(b)">View</button>
                  <button class="btn btn-sm btn-outline-primary" (click)="csv(b)">CSV</button>
                  @if (!isRunning(b)) { <button class="act" (click)="remove(b)" title="Delete from history" [attr.aria-label]="'Delete ' + b.name + ' from history'"><i class="bx bx-trash"></i></button> }
                </td></tr>
            }</tbody></table></div>
        } @else {
          <div class="empty"><i class="bx bx-history"></i><div class="fw-medium">{{ history.on() ? 'Your batches will be listed here' : 'History is off' }}</div>
            <div class="small text-muted">{{ history.on() ? 'Read a folder and it is saved by itself.' : 'Turn it on to save the batches you read from now on.' }}</div></div>
        }
      </section>
    }`,
  styles: `
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; }
    .stat { display: flex; justify-content: space-between; padding: 1rem 1.1rem; background: var(--surface-2); --t: var(--theme-color);
      .num { font-size: 1.6rem; font-weight: 600; line-height: 1.1; } .lbl { font-size: .8rem; color: var(--text-soft); } i { font-size: 1.8rem; color: var(--t); opacity: .85; }
      &[data-tone=bad] { --t: var(--status-rejected-color); } &[data-tone=warn] { --t: var(--status-progress-color); } &[data-tone=ok] { --t: var(--status-completed-color); } }
    .search { position: relative; i { position: absolute; left: .6rem; top: .55rem; color: var(--text-soft); } input { padding-left: 1.9rem; width: 280px; max-width: 100%; } }
    .wrap { max-height: 62vh; overflow: auto; border-radius: .6rem; border: 1px solid var(--theme-border-color); }
    thead th { position: sticky; top: 0; background: var(--theme-color-faint-30); font-weight: 500; font-size: .8rem; white-space: nowrap; z-index: 1; padding-block: .7rem; }
    td { font-size: .82rem; } .mono { font-family: Consolas, monospace; } .nowrap { white-space: nowrap; }
    .file { max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    td .btn { margin-left: .35rem; } td .act { margin-left: .35rem; }
    .bad { color: var(--status-rejected-color); font-weight: 600; }
    .again { font-size: .68rem; font-weight: 500; padding: .1rem .45rem; border-radius: 1rem; background: var(--theme-color-faint-30); color: var(--theme-color); }
    .act { border: 0; background: none; color: var(--status-rejected-color); font-size: 1.15rem; vertical-align: middle; }
    .empty { text-align: center; padding: 2.5rem 1rem; i { font-size: 2.4rem; color: var(--theme-color); } }
    .switch { display: inline-flex; align-items: center; gap: .45rem; cursor: pointer; white-space: nowrap;
      input { position: absolute; opacity: 0; } .knob { width: 34px; height: 20px; border-radius: 20px; background: var(--status-muted-color); position: relative; transition: background .2s; }
      .knob::after { content: ''; position: absolute; left: 3px; top: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: left .2s; }
      input:checked + .knob { background: var(--theme-color); } input:checked + .knob::after { left: 17px; }
      input:focus-visible + .knob { outline: 3px solid var(--theme-color-faint-50); } }`,
})
export class HistoryView {
  protected readonly history = inject(HistoryService);
  private readonly engine = inject(EngineService);
  readonly resume = output<Summary>();
  protected readonly days = KEEP_DAYS;
  protected readonly opened = signal<{ line: Summary; batch: Batch; find: string } | null>(null);
  protected readonly query = signal('');
  protected readonly hits = signal<Hit[]>([]);
  protected readonly searching = signal(false);
  protected readonly busy = signal(false);
  private timer = 0;

  protected readonly cards = computed(() => {
    const all = this.history.batches(), sum = (f: (s: Summary) => number) => all.reduce((n, s) => n + f(s), 0);
    return [
      { label: `Batches, last ${KEEP_DAYS} days`, value: all.length, icon: 'bx-layer', tone: '' },
      { label: 'Pages read', value: sum((s) => s.pages), icon: 'bx-file', tone: '' },
      { label: 'Renamed', value: sum((s) => s.renamed), icon: 'bx-check-circle', tone: 'ok' },
      { label: 'Errors', value: sum((s) => s.errors), icon: 'bx-x-circle', tone: 'bad' },
      { label: 'Batches to resume', value: all.filter((s) => unfinished(s) && !this.isRunning(s)).length, icon: 'bx-time-five', tone: 'warn' },
    ];
  });

  constructor() { void this.history.refresh(); }

  /** Being read here (known at once) or in another tab (known from the last refresh). */
  protected isRunning = (b: Summary) => (this.engine.progress().running && this.engine.summary()?.id === b.id) || (this.engine.summary()?.id !== b.id && this.history.running().has(b.id));
  protected canCarryOn = unfinished;
  protected state = stateOf;
  protected tone = (b: Summary) => ({ Incomplete: 'badge-Check', 'Has errors': 'badge-Error', Complete: 'badge-Renamed' })[stateOf(b)];
  protected party = (r: StampRow) => r.fields['first_party'] ?? r.fields['First Party Name'] ?? '';

  protected search(q: string): void {
    this.query.set(q);
    clearTimeout(this.timer);
    if (q.trim().length < 3) return this.hits.set([]);
    this.searching.set(true);
    this.timer = window.setTimeout(async () => {
      const hits = await this.history.search(q).catch(() => []);
      if (this.query() !== q) return; // typed on since: a newer search is on its way
      this.hits.set(hits); this.searching.set(false);
    }, 250);
  }

  protected async view(line: Summary, find = ''): Promise<void> {
    const batch = await this.history.get(line.id).catch(() => undefined);
    if (batch) this.opened.set({ line, batch, find }); else await this.history.refresh();
  }

  protected async csv(line: Summary): Promise<void> {
    const batch = await this.history.get(line.id).catch(() => undefined);
    if (batch) download(new Blob([toCsv(batch.rows)], { type: 'text/csv' }), `${line.name} - stamp list - ${day(line.at)}.csv`);
  }

  protected async saveAll(): Promise<void> {
    this.busy.set(true);
    try { await saveHistoryCsv(this.history); } finally { this.busy.set(false); }
  }

  protected remove(b: Summary): void {
    if (confirm(`Delete ${b.name} from the history? This cannot be undone. CSV files you saved are not affected.`)) void this.history.remove([b.id]);
  }

  protected clearAll(): void {
    const ids = this.history.batches().filter((b) => !this.isRunning(b)).map((b) => b.id);
    if (ids.length && confirm(`Delete all ${ids.length} batches from the history? This cannot be undone.`)) void this.history.remove(ids);
  }

  protected toggle(e: Event): void {
    this.history.turn((e.target as HTMLInputElement).checked);
    if (this.history.on()) void this.engine.saveNow(); // the batch on screen is saved from now on too
  }
}

const day = (at: number) => { const d = new Date(at), two = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

/** The whole history as one CSV, with the batch and its date in front of every row. */
export async function saveHistoryCsv(history: HistoryService): Promise<void> {
  const { rows, batchOf } = await history.everything();
  const csv = toCsv(rows, [{ header: 'Batch', value: (r) => batchOf.get(r)?.name ?? '' }, { header: 'Read on', value: (r) => day(batchOf.get(r)?.at ?? 0) }]);
  download(new Blob([csv], { type: 'text/csv' }), `stamp history - ${day(Date.now())}.csv`);
}
