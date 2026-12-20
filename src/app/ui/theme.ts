export type Theme = 'light' | 'dark';
const KEY = 'stamp-renamer.theme';

/** The person's earlier choice on this computer, else the computer's own light/dark setting. */
export function initialTheme(saved: string | null, prefersDark: boolean): Theme {
  return saved === 'light' || saved === 'dark' ? saved : prefersDark ? 'dark' : 'light';
}

/** Bootstrap 5.3 switches its own colours on data-bs-theme; styles.scss switches ours on the same attribute. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset['bsTheme'] = theme;
}

export function startTheme(): Theme {
  const theme = initialTheme(localStorage.getItem(KEY), matchMedia('(prefers-color-scheme: dark)').matches);
  applyTheme(theme);
  return theme;
}

/**
 * Switch theme with an ink spread: the new theme grows as a circle from (x, y), the toggle, until it covers the
 * farthest corner. View Transitions snapshot the old page and reveal the new one through a growing clip-path.
 * Browsers without View Transitions, or with reduced motion on, just switch.
 */
export function wipeTo(theme: Theme, x: number, y: number): void {
  localStorage.setItem(KEY, theme);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduce) return applyTheme(theme);
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(() => applyTheme(theme)).ready.then(() =>
    document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 700, easing: 'cubic-bezier(.65, 0, .35, 1)', pseudoElement: '::view-transition-new(root)' },
    ));
}
