import { computed, linkedSignal, Signal } from '@angular/core';

const STEP = 100;

/**
 * Only the rows near the screen are drawn: 100 to start, 100 more each time the scroll nears the end, back to 100 when
 * the filter (`key`) changes. Drawing or dropping 1,000 rows of 13-17 cells at once froze the page.
 */
export function rowWindow<T>(all: Signal<T[]>, key: () => unknown) {
  const limit = linkedSignal<unknown, number>({ source: key, computation: () => STEP });
  return {
    rows: computed(() => all().slice(0, limit())),
    onScroll(e: Event): void {
      const el = e.target as HTMLElement;
      if (limit() < all().length && el.scrollTop + el.clientHeight > el.scrollHeight - 800) limit.update((n) => n + STEP);
    },
  };
}
