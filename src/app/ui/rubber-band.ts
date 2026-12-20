import { Directive, ElementRef, inject } from '@angular/core';

/**
 * Rubber band at the scroll edges: scrolling past the top or bottom of the element (or the page, when the element
 * itself does not scroll) stretches its content a little, with more resistance the further it goes, and it springs
 * back when the wheel stops. Inner scroll areas that can still move in that direction get the wheel first.
 */
@Directive({ selector: '[rubberBand]', host: { '(wheel)': 'onWheel($event)' } })
export class RubberBand {
  private readonly el: HTMLElement = inject(ElementRef).nativeElement;
  private pulled = 0;
  private timer = 0;

  protected onWheel(e: WheelEvent & { rubberDone?: boolean }) {
    if (e.rubberDone || e.ctrlKey || !e.deltaY || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    e.rubberDone = true; // the innermost rubber band handles it; an outer one does not stretch as well
    const up = e.deltaY < 0;
    const canMove = (s: Element) => (up ? s.scrollTop > 0 : s.scrollTop + s.clientHeight < s.scrollHeight - 1);
    for (let n = e.target as Element | null; n && n !== this.el; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY) && canMove(n)) return;
    }
    const own = this.el.scrollHeight > this.el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(this.el).overflowY);
    if (canMove(own ? this.el : document.scrollingElement!)) return; // not at the edge: an ordinary scroll

    this.pulled -= e.deltaY;
    const stretch = Math.sign(this.pulled) * 70 * (1 - Math.exp(-Math.abs(this.pulled) / 260)); // never past 70px
    this.move(`translateY(${stretch.toFixed(1)}px)`, 'none');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.pulled = 0; this.move('', 'transform .45s cubic-bezier(.25, 1.4, .5, 1)'); }, 120);
  }

  private move(transform: string, transition: string) {
    for (const c of Array.from(this.el.children) as HTMLElement[]) { c.style.transition = transition; c.style.transform = transform; }
  }
}
