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
 * An ink-splash outline around (x, y): a polygon whose every point lies at least r out (so a splash sized to the
 * farthest corner covers the page), with a lumpy rim from two slow waves plus thin splatter spikes where a drop is
 * big. `drops` (0-1, one per point) fixes where the spikes are for one splash; `wobble` shifts the rim as it grows.
 */
export function splash(x: number, y: number, r: number, drops: number[], wobble: number): string {
  const n = drops.length;
  const big = (i: number) => { const d = drops[(i + n) % n]; return d > 0.82 ? ((d - 0.82) / 0.18) * 0.6 : 0; };
  return `polygon(${drops.map((_, i) => {
    const a = (2 * Math.PI * i) / n;
    const rim = 0.08 * (1 + Math.sin(5 * a + wobble * 3)) + 0.06 * (1 + Math.sin(9 * a + 1.3 + wobble * 2));
    // A drop's streak tapers over its two neighbours each side, so it reads as a splatter, not a sharp triangle.
    const spike = Math.max(big(i), 0.6 * big(i - 1), 0.6 * big(i + 1), 0.25 * big(i - 2), 0.25 * big(i + 2));
    const k = r * (1 + rim + spike);
    return `${(x + k * Math.cos(a)).toFixed(1)}px ${(y + k * Math.sin(a)).toFixed(1)}px`;
  }).join(', ')})`;
}

/**
 * Switch theme with an ink splash: the new theme bursts out of (x, y), the toggle, as a ragged splash that keeps
 * spreading until it covers the farthest corner. View Transitions snapshot the old page and reveal the new one
 * through the animated clip-path. Browsers without View Transitions, or with reduced motion on, just switch.
 */
export function wipeTo(theme: Theme, x: number, y: number): void {
  localStorage.setItem(KEY, theme);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduce) return applyTheme(theme);
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const drops = Array.from({ length: 140 }, Math.random);
  // A fast burst to a small splat, then the ink soaks outward more slowly.
  const frames = [[0, 0, 0], [0.18, 0.16, 0.4], [0.5, 0.5, 1.1], [1, 1, 1.6]] as const;
  document.startViewTransition(() => applyTheme(theme)).ready.then(() =>
    document.documentElement.animate(
      frames.map(([offset, size, wobble]) => ({ offset, clipPath: splash(x, y, far * size, drops, wobble) })),
      { duration: 900, easing: 'cubic-bezier(.3, .7, .4, 1)', pseudoElement: '::view-transition-new(root)' },
    ));
}
