import { afterRenderEffect, ChangeDetectionStrategy, Component, computed, ElementRef, input, viewChildren } from '@angular/core';
import { rollTo } from './roll';

/**
 * A count whose digits roll into place like a car odometer, never swap. Each digit is a strip behind a one-digit
 * window, moved by translateY, and only ever forward while the count rises (roll.ts). Strips are tracked by place
 * from the right, so when 9 becomes 10 the units strip rolls 9 -> 0 and only the new tens strip is added; a new
 * strip rolls up from 0 (@starting-style).
 */
@Component({
  selector: 'app-odometer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="odo" role="img" [attr.aria-label]="value()">
      @for (d of digits(); track d.place) {
        <span class="win" aria-hidden="true"><span class="size">{{ d.digit }}</span><span #strip class="strip" (transitionend)="settle(strip)">
          @for (n of faces; track $index) { <span>{{ n }}</span> }
        </span></span>
      }
    </span>`,
  styles: `
    .odo { display: inline-flex; font-variant-numeric: tabular-nums; }
    /* The font has no equal-width digits: a window is as wide as the digit it shows, or a 1 leaves a gap ("1 01"). */
    .win { display: inline-block; position: relative; height: 1em; line-height: 1em; overflow: hidden; }
    .size { visibility: hidden; }
    .strip { position: absolute; top: 0; left: -1em; right: -1em; text-align: center; display: flex; flex-direction: column; transition: transform .6s cubic-bezier(.2, .8, .2, 1); }
    .strip > span { height: 1em; }
    @starting-style { .strip { transform: translateY(0) !important; } }
    @media (prefers-reduced-motion: reduce) { .strip { transition: none; } }`,
})
export class Odometer {
  readonly value = input.required<number>();
  protected readonly faces = Array.from({ length: 20 }, (_, i) => i % 10);
  protected readonly digits = computed(() => {
    const s = String(Math.max(0, Math.trunc(this.value())));
    return [...s].map((c, i) => ({ place: s.length - i, digit: +c }));
  });

  private readonly strips = viewChildren<ElementRef<HTMLElement>>('strip');
  private last = 0;

  constructor() {
    afterRenderEffect(() => {
      const digits = this.digits(), strips = this.strips(), up = this.value() > this.last;
      this.last = this.value();
      strips.forEach(({ nativeElement: el }, i) => {
        const target = Number(el.dataset['at'] ?? 0), next = rollTo(target, () => position(el), digits[i].digit, up);
        if (next.to === target && el.dataset['at']) return;
        if (next.from !== undefined) jump(el, next.from);
        move(el, next.to);
      });
    });
  }

  /** A roll that ended in the second run is put back on the same digit in the first, without a transition. */
  protected settle(el: HTMLElement): void {
    const at = Number(el.dataset['at']);
    if (at >= 10) jump(el, at - 10);
  }
}

/** Sends a strip so that its item `at` shows in the window. */
function move(el: HTMLElement, at: number): void {
  el.dataset['at'] = String(at);
  el.style.transform = `translateY(${-at}em)`;
}
function jump(el: HTMLElement, at: number): void {
  el.style.transition = 'none';
  move(el, at);
  void el.offsetHeight; // applied before the transition comes back
  el.style.transition = '';
}
/** Where a strip is at this instant, in items, part way through a roll included. */
function position(el: HTMLElement): number {
  const t = getComputedStyle(el).transform;
  return t === 'none' ? 0 : -new DOMMatrixReadOnly(t).m42 / parseFloat(getComputedStyle(el).fontSize);
}
