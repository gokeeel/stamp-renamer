import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * A count whose digits roll into place like a car odometer, never swap. Each digit is a 0-9 strip behind a
 * one-digit window, moved by translateY. Strips are tracked by place from the right, so when 9 becomes 10 the
 * units strip rolls 9 -> 0 and only the new tens strip is added; a new strip rolls up from 0 (@starting-style).
 */
@Component({
  selector: 'app-odometer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="odo" role="img" [attr.aria-label]="value()">
      @for (d of digits(); track d.place) {
        <span class="win" aria-hidden="true"><span class="strip" [style.transform]="'translateY(' + -d.digit + 'em)'">
          @for (n of ten; track n) { <span>{{ n }}</span> }
        </span></span>
      }
    </span>`,
  styles: `
    .odo { display: inline-flex; font-variant-numeric: tabular-nums; }
    .win { display: inline-block; height: 1em; line-height: 1em; overflow: hidden; }
    .strip { display: flex; flex-direction: column; transition: transform .6s cubic-bezier(.2, .8, .2, 1); }
    .strip > span { height: 1em; }
    @starting-style { .strip { transform: translateY(0) !important; } }
    @media (prefers-reduced-motion: reduce) { .strip { transition: none; } }`,
})
export class Odometer {
  readonly value = input.required<number>();
  protected readonly ten = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  protected readonly digits = computed(() => {
    const s = String(Math.max(0, Math.trunc(this.value())));
    return [...s].map((c, i) => ({ place: s.length - i, digit: +c }));
  });
}
