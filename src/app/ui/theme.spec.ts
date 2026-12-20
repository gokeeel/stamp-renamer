import { initialTheme, makeSplash, splashPath } from './theme';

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

describe('ink splash (body, arms ending in drops, loose droplets)', () => {
  // A fixed sequence instead of Math.random, so the test always sees the same splash.
  const seq = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  it('has an uneven body that never dips inside radius 1, several arms, and many droplets', () => {
    const s = makeSplash(seq());
    expect(Math.min(...s.body.map(([, r]) => r))).toBeGreaterThanOrEqual(1.05);
    expect(Math.max(...s.body.map(([, r]) => r)) - Math.min(...s.body.map(([, r]) => r))).toBeGreaterThan(0.15);
    expect(s.arms.length).toBeGreaterThanOrEqual(6);
    expect(s.drops.length).toBeGreaterThanOrEqual(20);
  });

  it('draws one round drop at the end of every arm and one per loose droplet', () => {
    const s = makeSplash(seq());
    const arcs = (splashPath(s, 100, 50, 300).match(/A/g) ?? []).length;
    expect(arcs).toBe(2 * (s.arms.length + s.drops.length)); // a circle is two half-arcs
  });

  it('keeps the same commands at every size, so the browser can morph one frame into the next', () => {
    const s = makeSplash(seq());
    const cmds = (k: number) => splashPath(s, 0, 0, k).replace(/[^MLCAZ]/g, '');
    expect(cmds(1)).toBe(cmds(900));
  });

  it('is lopsided: not the same splash twice', () => {
    expect(splashPath(makeSplash(seq(7)), 0, 0, 100)).not.toBe(splashPath(makeSplash(seq(99)), 0, 0, 100));
  });
});
