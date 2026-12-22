import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { StampRow } from '../engine/batch';
import { rowWindow } from './row-window';
import { columns } from '../export/columns';

const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** Read-only spreadsheet view: every column the CSV has, with A/B/C and 1/2/3 headers like Excel. */
@Component({
  selector: 'app-sheet-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fx"><span class="ref">{{ ref() }}</span><span class="val">{{ value() }}</span></div>
    <div class="grid" (scroll)="win.onScroll($event)">
      <table>
        <thead>
          <tr><th class="corner"></th>@for (c of cols(); track $index) { <th>{{ letters[$index] }}</th> }</tr>
          <tr><th class="rn">1</th>@for (c of cols(); track $index) { <td class="hd" (click)="pick(0, $index, c.header)">{{ c.header }}</td> }</tr>
        </thead>
        <tbody>
          @for (r of win.rows(); track r.id; let i = $index) {
            <tr><th class="rn">{{ i + 2 }}</th>
              @for (c of cols(); track $index) {
                <td [class.sel]="cell()[0] === i + 1 && cell()[1] === $index" (click)="pick(i + 1, $index, c.value(r))">{{ c.value(r) }}</td>
              }</tr>
          }
        </tbody>
      </table>
    </div>`,
  styles: `
    .fx { display: flex; border: 1px solid var(--grid-line); border-bottom: 0; font-size: .8rem; font-family: Consolas, monospace;
      .ref { width: 70px; padding: .3rem .5rem; border-right: 1px solid var(--grid-line); background: var(--grid-head); } .val { padding: .3rem .6rem; white-space: pre; overflow: hidden; } }
    .grid { max-height: 62vh; overflow: auto; border: 1px solid var(--grid-line); }
    table { border-collapse: collapse; font-size: .78rem; }
    th, td { border: 1px solid var(--grid-line); padding: .2rem .5rem; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
    thead th { position: sticky; top: 0; background: var(--grid-head); font-weight: 500; color: var(--text-soft); text-align: center; z-index: 2; }
    thead tr:nth-child(2) td { position: sticky; top: 25px; z-index: 2; }
    .hd { background: #612E86; color: #fff; font-weight: 600; }
    .rn { position: sticky; left: 0; background: var(--grid-head); color: var(--text-soft); font-weight: 400; min-width: 42px; text-align: center; z-index: 1; }
    .corner { left: 0; z-index: 3; }
    td { cursor: cell; user-select: text; }
    td.sel { outline: 2px solid #1a7f37; outline-offset: -2px; }`,
})
export class SheetView {
  readonly rows = input.required<StampRow[]>();
  /** Changes when the page's filter does, so the sheet starts from its top rows again. */
  readonly filter = input('');
  protected readonly win = rowWindow(this.rows, () => this.filter());
  protected readonly cols = computed(() => columns(this.rows()));
  protected readonly letters = Array.from({ length: 200 }, (_, i) => letter(i));
  protected readonly cell = signal<[number, number]>([-1, -1]);
  protected readonly value = signal<string | number>('');
  protected readonly ref = computed(() => (this.cell()[0] < 0 ? '' : `${letter(this.cell()[1])}${this.cell()[0] + 1}`));
  protected pick(row: number, col: number, v: string | number) { this.cell.set([row, col]); this.value.set(v); }
}
