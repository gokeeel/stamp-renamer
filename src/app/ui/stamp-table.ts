import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, model, output, signal } from '@angular/core';
import { hasStatus, SEEN, StampRow } from '../engine/batch';
import { rowWindow } from './row-window';

export interface NumberEdit { id: number; number: string }

/** How long a deleted row takes to fold away (the fold-* animations below). */
const FOLD_MS = 350;

@Component({
  selector: 'app-stamp-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filters d-flex gap-2 flex-wrap mb-2">
      <select class="form-select" (change)="state.set(sel($event))" aria-label="Filter by state">
        <option value="">All states</option>@for (s of states(); track s) { <option [value]="s">{{ s }}</option> }</select>
      <select class="form-select" (change)="status.set(sel($event))" aria-label="Filter by status">
        <option value="" [selected]="!status()">All statuses</option>@for (s of statuses; track s) { <option [value]="s" [selected]="s === status()">{{ s }}</option> }</select>
      <select class="form-select" (change)="from.set(sel($event))" aria-label="Filter by source">
        <option value="">Read from: any</option>@for (s of sources(); track s) { <option [value]="s">{{ s }}</option> }</select>
      <div class="search"><i class="bx bx-search"></i>
        <input class="form-control" placeholder="Search number or file" [value]="q()" (input)="q.set(sel($event))" aria-label="Search" /></div>
      <span class="ms-auto small text-muted align-self-center">{{ shown().length }} of {{ rows().length }} rows</span>
    </div>
    <div class="wrap" (scroll)="win.onScroll($event)">
      <table class="table table-hover align-middle mb-0">
        <thead><tr><th>#</th><th>Number</th><th>Type</th><th>System</th><th>State</th><th>Duty</th><th>Issued</th>
          <th>File</th><th>Page</th><th>Read from</th><th>Status</th><th>New name</th><th></th></tr></thead>
        <tbody>
          @for (r of win.rows(); track r.id) {
            <tr [class.row-leave]="leaving() === r.id">
              <td class="text-muted"><div class="c">{{ place().get(r.id) }}</div></td>
              <td class="mono" [class.edited]="r.readFrom === 'Edited'"><div class="c">
                @if (editing() === r.id) {
                  <input #box class="form-control form-control-sm mono" [value]="r.number" (keydown.enter)="save(r, box.value)"
                         (keydown.escape)="editing.set(0)" (blur)="save(r, box.value)" aria-label="Stamp number" />
                } @else { {{ r.number || '—' }} }
              </div></td>
              <td><div class="c">{{ r.numberType }}</div></td><td><div class="c">{{ r.system }}</div></td><td><div class="c">{{ r.state }}</div></td>
              <td><div class="c">{{ r.fields['stamp_duty'] }}</div></td><td class="nowrap"><div class="c">{{ r.fields['issued'] }}</div></td>
              <td class="file" [title]="r.path"><div class="c">{{ r.path }}</div></td>
              <td><div class="c">{{ r.page || '' }}@if (r.pages > 1) {<span class="text-muted">/{{ r.pages }}</span>}</div></td>
              <td><div class="c">{{ r.readFrom }}</div></td>
              <td><div class="c"><span class="badge-status badge-{{ r.status.replaceAll(' ', '-') }}" [title]="r.note">{{ r.status }}</span>
                @if (r.note) { <div class="note">{{ r.note }}</div> }
                @if (r.seen) { <div class="note seen"><i class="bx bx-history"></i> {{ r.seen }}</div> }</div></td>
              <td class="file mono" [title]="r.newName"><div class="c">{{ r.newName }}</div></td>
              <td class="actions"><div class="c">@if (!viewOnly()) {
                @if (r.page) { <button class="act" (click)="open.emit(r)" title="Preview" [attr.aria-label]="'Preview page ' + r.page"><i class="bx bx-show"></i></button> }
                @if (r.status !== 'Error' || r.page) { <button class="act" (click)="startEdit(r)" title="Edit number" aria-label="Edit number"><i class="bx bx-edit-alt"></i></button> }
                <button class="act del" (click)="remove(r)" title="Remove from list" aria-label="Remove row"><i class="bx bx-trash"></i></button>
              }</div></td>
            </tr>
          }
        </tbody>
      </table>
    </div>`,
  styles: `
    .filters .form-select { width: auto; min-width: 150px; }
    .search { position: relative; i { position: absolute; left: .6rem; top: .55rem; color: var(--text-soft); } input { padding-left: 1.9rem; width: 230px; } }
    .wrap { max-height: 62vh; overflow: auto; border-radius: .6rem; border: 1px solid var(--theme-border-color); }
    thead th { position: sticky; top: 0; background: var(--theme-color-faint-30); font-weight: 500; font-size: .8rem; white-space: nowrap; z-index: 1;
      border-bottom: 1px solid var(--theme-color); }
    td { font-size: .8rem; }
    .mono { font-family: Consolas, monospace; font-size: .78rem; }
    .file { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nowrap { white-space: nowrap; }
    .note { font-size: .68rem; color: var(--text-soft); max-width: 220px; }
    .note.seen { color: var(--status-progress-color); font-weight: 500; }
    .actions { white-space: nowrap; }
    .act { border: 0; background: none; color: var(--theme-color); font-size: 1.15rem; padding: 0 .15rem; }
    .act.del { color: var(--status-rejected-color); }
    .edited { background: var(--edited-bg); }
    td input { min-width: 190px; }
    .file .c { overflow: hidden; text-overflow: ellipsis; }
    /* Delete: the row fades, then folds to nothing, and the rows below slide up into the gap. */
    tr.row-leave { animation: fold-row .35s ease-in forwards; } /* the row is dropped when this ends (FOLD_MS) */
    tr.row-leave td { animation: fold-cell .35s ease-in forwards; }
    tr.row-leave .c { interpolate-size: allow-keywords; overflow: hidden; animation: fold-content .35s ease-in forwards; }
    @keyframes fold-row { to { opacity: 0; } }
    @keyframes fold-cell { 40% { opacity: 0; } to { opacity: 0; padding-block: 0; border-bottom-width: 0; } }
    @keyframes fold-content { from { height: auto; } 40% { opacity: 0; } to { height: 0; opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { tr.row-leave, tr.row-leave td, tr.row-leave .c { animation-duration: 1ms; } }`,
})
export class StampTable {
  readonly rows = input.required<StampRow[]>();
  /** A past batch: nothing to preview, edit or remove. */
  readonly viewOnly = input(false);
  /** What the search box starts with (a page found through the history search). */
  readonly find = input('');
  readonly open = output<StampRow>();
  readonly edited = output<NumberEdit>();
  readonly removed = output<number>();
  /** Row id whose number is being edited; 0 = none. */
  /** 1, 2, 3 … down the whole batch, so a row keeps its number under a filter. Row ids are internal (file and page in one). */
  protected readonly place = computed(() => new Map(this.rows().map((r, i) => [r.id, i + 1])));
  protected readonly editing = signal(0);
  protected readonly statuses = ['Renamed', 'Edited', 'Duplicate', 'Check', 'No stamp found', 'Error', SEEN];
  protected readonly state = signal('');
  /** Shared with the page, so clicking a count card filters the table (and the dropdown follows). */
  readonly status = model('');
  protected readonly from = signal('');
  protected readonly q = linkedSignal(() => this.find());
  protected readonly states = computed(() => [...new Set(this.rows().map((r) => r.state).filter(Boolean))].sort());
  protected readonly sources = computed(() => [...new Set(this.rows().map((r) => r.readFrom).filter(Boolean))].sort());
  protected readonly shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.rows().filter((r) => (!this.state() || r.state === this.state()) && hasStatus(r, this.status())
      && (!this.from() || r.readFrom === this.from()) && (!q || r.number.toLowerCase().includes(q) || r.path.toLowerCase().includes(q)));
  });
  protected readonly win = rowWindow(this.shown, () => [this.state(), this.status(), this.from(), this.q()].join('\n'));
  /** The row being deleted, while it folds away. Only a delete animates: folding every row a filter hides froze the page. */
  protected readonly leaving = signal(0);
  protected sel = (e: Event) => (e.target as HTMLInputElement).value;

  protected startEdit(r: StampRow) {
    this.editing.set(r.id);
    setTimeout(() => document.querySelector<HTMLInputElement>('app-stamp-table td input')?.select()); // after it renders
  }

  protected save(r: StampRow, value: string) {
    if (this.editing() !== r.id) return; // Enter already saved; the blur that follows must not save twice
    this.editing.set(0);
    if (value.trim() !== r.number) this.edited.emit({ id: r.id, number: value });
  }

  protected remove(r: StampRow) {
    const what = r.number || (r.page ? `${r.path}, page ${r.page}` : r.path);
    if (!confirm(`Remove ${what} from the list? It will not be in the exports.`)) return;
    this.leaving.set(r.id);
    setTimeout(() => this.removed.emit(r.id), FOLD_MS); // not animationend: a filter may hide the row before it ends
  }
}
