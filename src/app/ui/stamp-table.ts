import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { StampRow } from '../engine/batch';

@Component({
  selector: 'app-stamp-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filters d-flex gap-2 flex-wrap mb-2">
      <select class="form-select" (change)="state.set(sel($event))" aria-label="Filter by state">
        <option value="">All states</option>@for (s of states(); track s) { <option [value]="s">{{ s }}</option> }</select>
      <select class="form-select" (change)="status.set(sel($event))" aria-label="Filter by status">
        <option value="">All statuses</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }</select>
      <select class="form-select" (change)="from.set(sel($event))" aria-label="Filter by source">
        <option value="">Read from: any</option>@for (s of sources(); track s) { <option [value]="s">{{ s }}</option> }</select>
      <div class="search"><i class="bx bx-search"></i>
        <input class="form-control" placeholder="Search number or file" (input)="q.set(sel($event))" aria-label="Search" /></div>
      <span class="ms-auto small text-muted align-self-center">{{ shown().length }} of {{ rows().length }} rows</span>
    </div>
    <div class="wrap">
      <table class="table table-hover align-middle mb-0">
        <thead><tr><th>#</th><th>Number</th><th>Type</th><th>System</th><th>State</th><th>Duty</th><th>Issued</th>
          <th>File</th><th>Page</th><th>Read from</th><th>Status</th><th>New name</th><th></th></tr></thead>
        <tbody>
          @for (r of shown(); track r.id) {
            <tr>
              <td class="text-muted">{{ r.id }}</td>
              <td class="mono">{{ r.number || '—' }}</td>
              <td>{{ r.numberType }}</td><td>{{ r.system }}</td><td>{{ r.state }}</td>
              <td>{{ r.fields['stamp_duty'] }}</td><td class="nowrap">{{ r.fields['issued'] }}</td>
              <td class="file" [title]="r.path">{{ r.path }}</td>
              <td>{{ r.page || '' }}@if (r.pages > 1) {<span class="text-muted">/{{ r.pages }}</span>}</td>
              <td>{{ r.readFrom }}</td>
              <td><span class="badge-status badge-{{ r.status.replaceAll(' ', '-') }}" [title]="r.note">{{ r.status }}</span>
                @if (r.note) { <div class="note">{{ r.note }}</div> }</td>
              <td class="file mono" [title]="r.newName">{{ r.newName }}</td>
              <td>@if (r.page) { <button class="eye" (click)="open.emit(r)" [attr.aria-label]="'Preview page ' + r.page"><i class="bx bx-show"></i></button> }</td>
            </tr>
          }
        </tbody>
      </table>
    </div>`,
  styles: `
    .filters .form-select { width: auto; min-width: 150px; }
    .search { position: relative; i { position: absolute; left: .6rem; top: .55rem; color: #999; } input { padding-left: 1.9rem; width: 230px; } }
    .wrap { max-height: 62vh; overflow: auto; border-radius: .6rem; border: 1px solid var(--theme-border-color); }
    thead th { position: sticky; top: 0; background: var(--theme-color-faint-30); font-weight: 500; font-size: .8rem; white-space: nowrap; z-index: 1;
      border-bottom: 1px solid var(--theme-color); }
    td { font-size: .8rem; }
    .mono { font-family: Consolas, monospace; font-size: .78rem; }
    .file { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nowrap { white-space: nowrap; }
    .note { font-size: .68rem; color: #777; max-width: 220px; }
    .eye { border: 0; background: none; color: var(--theme-color); font-size: 1.25rem; }`,
})
export class StampTable {
  readonly rows = input.required<StampRow[]>();
  readonly open = output<StampRow>();
  protected readonly statuses = ['Renamed', 'Duplicate', 'Check', 'No stamp found', 'Error'];
  protected readonly state = signal('');
  protected readonly status = signal('');
  protected readonly from = signal('');
  protected readonly q = signal('');
  protected readonly states = computed(() => [...new Set(this.rows().map((r) => r.state).filter(Boolean))].sort());
  protected readonly sources = computed(() => [...new Set(this.rows().map((r) => r.readFrom).filter(Boolean))].sort());
  protected readonly shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.rows().filter((r) => (!this.state() || r.state === this.state()) && (!this.status() || r.status === this.status())
      && (!this.from() || r.readFrom === this.from()) && (!q || r.number.toLowerCase().includes(q) || r.path.toLowerCase().includes(q)));
  });
  protected sel = (e: Event) => (e.target as HTMLInputElement).value;
}
