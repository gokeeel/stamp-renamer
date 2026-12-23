import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { StampRow } from '../engine/batch';
import { errorGroups } from '../engine/errors';
import type { Summary } from '../engine/resume';

/** What went wrong in a batch, counted by reason, with one button that reads only those pages again. */
@Component({
  selector: 'app-error-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let b = batch();
    <div class="panel" [class.warn]="!b.errors">
      <div class="head">
        <i class="bx" [class.bx-error]="b.errors" [class.bx-time-five]="!b.errors"></i>
        <div class="flex-grow-1">
          <div class="fw-semibold">{{ title() }}</div>
          <div class="small text-muted">{{ readPages() === 1 ? '1 page' : readPages() + ' pages' }} already read stay{{ readPages() === 1 ? 's' : '' }} as {{ readPages() === 1 ? 'it is' : 'they are' }}. Only what is missing is read again.</div>
        </div>
        @if (button(); as label) { <button class="btn btn-primary" (click)="resume.emit()"><i class="bx bx-play"></i> {{ label }}</button> }
      </div>
      @if (groups().length || b.filesLeft) {
        <ul>
          @for (g of groups(); track g.cause) {
            <li><b>{{ g.count }}</b><span>{{ g.label }}</span><span class="badge-status" [class.badge-Renamed]="g.resume" [class.badge-Check]="!g.resume">{{ g.action }}</span></li>
          }
          @if (b.filesLeft) { <li><b>{{ b.filesLeft }}</b><span>{{ b.filesLeft === 1 ? 'File' : 'Files' }} not finished, out of {{ b.files }}</span><span class="badge-status badge-Renamed">Can resume</span></li> }
        </ul>
      }
    </div>`,
  styles: `
    .panel { --c: var(--status-rejected-color); --b: var(--status-rejected-bg); border: 1px solid color-mix(in srgb, var(--c) 45%, transparent); border-radius: .75rem;
      background: var(--surface); overflow: hidden; &.warn { --c: var(--status-progress-color); --b: var(--status-progress-bg); } }
    .head { display: flex; align-items: center; gap: .75rem; flex-wrap: wrap; padding: .8rem 1rem; background: var(--b); > i { font-size: 1.5rem; color: var(--c); } }
    ul { list-style: none; margin: 0; padding: .35rem 1rem; }
    li { display: flex; align-items: center; gap: .75rem; padding: .45rem 0; font-size: .82rem; b { min-width: 2.6rem; text-align: right; font-weight: 600; }
      .badge-status { margin-left: auto; } + li { border-top: 1px solid var(--theme-border-color); } }`,
})
export class ErrorPanel {
  readonly batch = input.required<Summary>();
  readonly rows = input.required<StampRow[]>();
  readonly resume = output<void>();
  protected readonly groups = computed(() => errorGroups(this.rows()));
  protected readonly readPages = computed(() => this.batch().pages - this.rows().filter((r) => r.page && r.status === 'Error').length);
  protected readonly title = computed(() => {
    const b = this.batch(), errors = b.errors ? `${b.errors} ${b.errors === 1 ? 'error' : 'errors'}` : '';
    return errors ? `${b.name}: ${errors}${b.filesLeft ? ', and it stopped before the end' : ''}` : `${b.name}: stopped before the end`;
  });
  protected readonly button = computed(() => {
    const b = this.batch();
    if (b.filesLeft) return 'Resume';
    if (b.retry) return `Resume ${b.retry}`;
    return this.groups().some((g) => g.cause === 'locked' || g.cause === 'damaged') ? 'Choose fixed files' : '';
  });
}
