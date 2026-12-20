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
 * One ink splash, in units of its body radius: an uneven body (angle, radius >= 1.05), arms that shoot out and end in
 * a drop, and loose droplets. Everything leans toward a random throw direction, so no two splashes look alike and
 * none is symmetric, like a real splat.
 */
export interface Splash {
  body: [number, number][];
  arms: { a: number; len: number; w: number; tip: number }[];
  drops: { a: number; d: number; r: number }[];
}

export function makeSplash(rnd: () => number): Splash {
  const throwAt = rnd() * 2 * Math.PI, n = 14;
  const lean = (a: number) => Math.max(0, Math.cos(a - throwAt)); // 1 toward the throw, 0 on the far side
  const towardThrow = () => (rnd() < 0.7 ? throwAt + (rnd() - 0.5) * 2.6 : rnd() * 2 * Math.PI);
  const body = Array.from({ length: n }, (_, i): [number, number] => {
    const a = (2 * Math.PI * (i + (rnd() - 0.5) * 0.5)) / n;
    return [a, (1.05 + rnd() * 0.3) * (1 + 0.35 * lean(a))];
  });
  const arms = Array.from({ length: 6 + Math.floor(rnd() * 4) }, () => {
    const a = towardThrow();
    return { a, len: 1.45 + rnd() * 0.8 + 0.5 * lean(a), w: 0.05 + rnd() * 0.05, tip: 0.05 + rnd() * 0.05 };
  });
  const drops = Array.from({ length: 24 + Math.floor(rnd() * 12) }, () => {
    const a = towardThrow();
    return { a, d: 1.5 + rnd() * 1.6 + lean(a), r: 0.012 + rnd() ** 2 * 0.07 };
  });
  return { body, arms, drops };
}

/**
 * The splash as an SVG path, centred on (x, y) with body radius k px. Every shape is drawn clockwise, so where they
 * overlap they add up (nonzero fill) instead of punching holes. The commands never depend on k: only the numbers do,
 * which lets the browser morph a small splash into a big one.
 */
export function splashPath(s: Splash, x: number, y: number, k: number): string {
  const pt = (a: number, r: number) => [x + k * r * Math.cos(a), y + k * r * Math.sin(a)];
  const f = (n: number) => n.toFixed(1);
  const circle = (cx: number, cy: number, r: number) =>
    `M${f(cx - r)} ${f(cy)} A${f(r)} ${f(r)} 0 1 1 ${f(cx + r)} ${f(cy)} A${f(r)} ${f(r)} 0 1 1 ${f(cx - r)} ${f(cy)} Z`;
  // Body: a smooth closed curve through the points (Catmull-Rom turned into cubic Beziers).
  const p = s.body.map(([a, r]) => pt(a, r)), n = p.length, at = (i: number) => p[(i + n) % n];
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += ` C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  d += ' Z';
  // Arms: a thin wedge from inside the body out to the tip, which ends in a round drop.
  for (const { a, len, w, tip } of s.arms) {
    const [ax, ay] = pt(a - w, 0.9), [tx, ty] = pt(a, len), [bx, by] = pt(a + w, 0.9), [dx, dy] = pt(a, len + tip * 0.6);
    d += ` M${f(ax)} ${f(ay)} L${f(tx)} ${f(ty)} L${f(bx)} ${f(by)} Z ${circle(dx, dy, k * tip)}`;
  }
  for (const { a, d: dist, r } of s.drops) { const [cx, cy] = pt(a, dist); d += ' ' + circle(cx, cy, k * r); }
  return d;
}

/**
 * Switch theme with an ink splash: the new theme lands on the toggle as a small splat (body, arms, droplets), then
 * spreads until its body covers the farthest corner. View Transitions snapshot the old page and reveal the new one
 * through the animated clip-path. Browsers without View Transitions, or with reduced motion on, just switch.
 */
export function wipeTo(theme: Theme, x: number, y: number): void {
  localStorage.setItem(KEY, theme);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduce) return applyTheme(theme);
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const s = makeSplash(Math.random);
  const clip = (k: number) => `path("${splashPath(s, x, y, k)}")`;
  document.startViewTransition(() => applyTheme(theme)).ready.then(() =>
    document.documentElement.animate(
      [
        { offset: 0, clipPath: clip(0.5), easing: 'cubic-bezier(.15, .85, .3, 1)' }, // the splat lands fast
        { offset: 0.22, clipPath: clip(70), easing: 'cubic-bezier(.5, 0, .3, 1)' },  // then the ink spreads
        { offset: 1, clipPath: clip(far * 1.15) },       // body (radius >= 1.05) past the farthest corner
      ],
      { duration: 1000, pseudoElement: '::view-transition-new(root)' },
    ));
}
