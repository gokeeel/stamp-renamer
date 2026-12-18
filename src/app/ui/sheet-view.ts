import { ChangeDetectionStrategy, Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { StampRow } from '../engine/batch';
import { Column, columns } from '../export/columns';

const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

export interface CellEdit { id: number; change: (r: StampRow) => StampRow }

/**
 * Spreadsheet view: every column the XLSX has, with A/B/C and 1/2/3 headers like Excel.
 * Number, Note and the extracted fields can be corrected in place; the rest (file, status, new name…)
 * are worked out from the number and shaded grey.
 */
@Component({
  selector: 'app-sheet-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fx">
      <span class="ref">{{ ref() }}</span>
      <span class="val">{{ value() }}</span>
      <span class="hint">{{ hint() }}</span>
    </div>
    <div class="grid" tabindex="0" (keydown)="key($event)">
      <table>
        <thead>
          <tr><th class="corner"></th>@for (c of cols(); track $index) { <th>{{ letters[$index] }}</th> }</tr>
          <tr><th class="rn">1</th>@for (c of cols(); track $index) { <td class="hd" (click)="pick(0, $index)">{{ c.header }}</td> }</tr>
        </thead>
        <tbody>
          @for (r of rows(); track r.id; let i = $index) {
            <tr><th class="rn">{{ i + 2 }}</th>
              @for (c of cols(); track $index; let j = $index) {
                <td [class.sel]="cell()[0] === i + 1 && cell()[1] === j" [class.ro]="!c.edit"
                    [class.edited]="c.header === 'Number' && r.readFrom === 'Edited'"
                    (click)="pick(i + 1, j)" (dblclick)="start()">
                  @if (editing() && cell()[0] === i + 1 && cell()[1] === j) {
                    <input #box [value]="draft()" (input)="draft.set(box.value)" (blur)="commit()"
                           (keydown.enter)="commit(); $event.stopPropagation()" (keydown.escape)="cancel(); $event.stopPropagation()" />
                  } @else { {{ c.value(r) }} }
                </td>
              }</tr>
          }
        </tbody>
      </table>
    </div>`,
  styles: `
    .fx { display: flex; border: 1px solid #d0d7de; border-bottom: 0; font-size: .8rem; font-family: Consolas, monospace;
      .ref { width: 70px; padding: .3rem .5rem; border-right: 1px solid #d0d7de; background: #f6f8fa; }
      .val { flex: 1; padding: .3rem .6rem; white-space: pre; overflow: hidden; }
      .hint { padding: .3rem .6rem; color: #6a737d; font-family: Poppins, sans-serif; font-size: .72rem; } }
    .grid { max-height: 62vh; overflow: auto; border: 1px solid #d0d7de; outline: none; }
    table { border-collapse: collapse; font-size: .78rem; }
    th, td { border: 1px solid #e1e4e8; padding: .2rem .5rem; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
    thead th { position: sticky; top: 0; background: #f3f3f3; font-weight: 500; color: #555; text-align: center; z-index: 2; }
    thead tr:nth-child(2) td { position: sticky; top: 25px; z-index: 2; }
    .hd { background: #612E86; color: #fff; font-weight: 600; }
    .rn { position: sticky; left: 0; background: #f3f3f3; color: #666; font-weight: 400; min-width: 42px; text-align: center; z-index: 1; }
    .corner { left: 0; z-index: 3; }
    td { cursor: cell; user-select: text; }
    td.ro { background: #f8f9fb; color: #57606a; }
    td.edited { background: #fff8c5; }
    td.sel { outline: 2px solid #1a7f37; outline-offset: -2px; }
    td input { width: 100%; min-width: 180px; border: 0; outline: none; font: inherit; padding: 0; background: #fff; }`,
})
export class SheetView {
  readonly rows = input.required<StampRow[]>();
  readonly edited = output<CellEdit>();
  protected readonly cols = computed(() => columns(this.rows()));
  protected readonly letters = Array.from({ length: 200 }, (_, i) => letter(i));
  /** [row, col]: row 0 is the header line, row n is rows()[n - 1]. */
  protected readonly cell = signal<[number, number]>([-1, -1]);
  protected readonly editing = signal(false);
  protected readonly draft = signal('');
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');

  private readonly col = computed((): Column | undefined => this.cols()[this.cell()[1]]);
  private readonly row = computed((): StampRow | undefined => this.rows()[this.cell()[0] - 1]);
  protected readonly ref = computed(() => (this.cell()[0] < 0 ? '' : `${letter(this.cell()[1])}${this.cell()[0] + 1}`));
  protected readonly value = computed(() => {
    const c = this.col(), r = this.row();
    return !c ? '' : !r ? c.header : c.value(r);
  });
  protected readonly hint = computed(() =>
    !this.row() ? 'Double-click or type to correct Number, Note or a field'
      : this.col()?.edit ? (this.editing() ? 'Enter to save · Esc to cancel' : 'Editable: double-click, Enter or start typing')
      : 'Worked out automatically');

  protected pick(row: number, col: number) {
    if (this.editing()) this.commit();
    this.cell.set([row, col]);
  }

  protected start(initial?: string) {
    const c = this.col(), r = this.row();
    if (!c?.edit || !r) return;
    this.draft.set(initial ?? String(c.value(r)));
    this.editing.set(true);
    setTimeout(() => { // after the input is rendered; caret at the end, like Excel's F2
      const box = this.box()?.nativeElement;
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  }

  protected commit() {
    if (!this.editing()) return;
    this.editing.set(false);
    const c = this.col(), r = this.row(), v = this.draft();
    if (c?.edit && r && v !== String(c.value(r))) this.edited.emit({ id: r.id, change: (row) => c.edit!(row, v) });
  }

  protected cancel() { this.editing.set(false); }

  protected key(e: KeyboardEvent) {
    if (this.editing()) {
      // Keys typed before the input has focus would be lost: keep them.
      if (document.activeElement !== this.box()?.nativeElement && e.key.length === 1) { e.preventDefault(); this.draft.update((d) => d + e.key); }
      return;
    }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); this.start(); }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); this.start(e.key); }
  }
}
