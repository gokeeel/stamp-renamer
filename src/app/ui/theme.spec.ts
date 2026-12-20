import { initialTheme, splash } from './theme';

describe('initialTheme (which theme a visit starts in)', () => {
  it("keeps the person's own choice from an earlier visit", () => {
    expect(initialTheme('dark', false)).toBe('dark');
    expect(initialTheme('light', true)).toBe('light');
  });

  it("follows the computer's light/dark setting until the person chooses", () => {
    expect(initialTheme(null, true)).toBe('dark');
    expect(initialTheme(null, false)).toBe('light');
    expect(initialTheme('purple', true)).toBe('dark'); // anything else stored is ignored
  });
});

describe('splash (the ink outline)', () => {
  const points = (poly: string) => poly.slice(8, -1).split(',').map((p) => p.trim().split(' ').map(parseFloat));
  const drops = Array.from({ length: 64 }, (_, i) => ((i * 37) % 64) / 64); // fixed "random" for the test

  it('is a ragged polygon that never dips inside its radius, so the last frame covers the whole page', () => {
    const pts = points(splash(100, 50, 400, drops, 1));
    expect(pts.length).toBe(64);
    const dist = pts.map(([x, y]) => Math.hypot(x - 100, y - 50));
    expect(Math.min(...dist)).toBeGreaterThanOrEqual(399.9);
    expect(Math.max(...dist)).toBeGreaterThan(500); // splatter spikes reach well past the body of the ink
  });

  it('keeps the same number of points at every size, so the browser can morph one frame into the next', () => {
    expect(points(splash(0, 0, 1, drops, 0)).length).toBe(points(splash(0, 0, 900, drops, 0.5)).length);
  });
});
