import { cornerSquares, otsuThreshold } from './image';
import { alignmentCentres, drawSquares, straighten } from './qr-grid';

/** A QR-like picture of n x n squares: real corner, timing and alignment marks, made-up data. */
function fakeQr(n: number): boolean[] {
  const dark = Array.from({ length: n * n }, (_, i) => ((i * 7919 + (i >> 3) * 104729) >> 4) % 2 === 0);
  const ring = (cy: number, cx: number, reach: number, light: number[]) => {
    for (let y = Math.max(0, cy - reach); y <= Math.min(n - 1, cy + reach); y++) for (let x = Math.max(0, cx - reach); x <= Math.min(n - 1, cx + reach); x++)
      dark[y * n + x] = !light.includes(Math.max(Math.abs(y - cy), Math.abs(x - cx)));
  };
  for (let i = 0; i < n; i++) dark[6 * n + i] = dark[i * n + 6] = i % 2 === 0;
  const pos = alignmentCentres(n), last = pos[pos.length - 1];
  for (const y of pos) for (const x of pos) if (!((y === 6 && (x === 6 || x === last)) || (x === 6 && y === last))) ring(y, x, 2, [1]);
  ring(3, 3, 4, [2, 4]); ring(3, n - 4, 4, [2, 4]); ring(n - 4, 3, 4, [2, 4]);
  return dark;
}

describe('straighten', () => {
  it('alignment patterns sit where the QR standard puts them', () => {
    expect([alignmentCentres(21), alignmentCentres(45), alignmentCentres(93), alignmentCentres(145)])
      .toEqual([[], [6, 22, 38], [6, 30, 58, 86], [6, 34, 60, 86, 112, 138]]);
  });
  it('reads every square of a QR whose rows drift up to a square off an even grid', () => {
    const n = 45, dark = fakeQr(n), px = 4, w = 240, h = 250, g = new Uint8ClampedArray(w * h).fill(220);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = (y - 25) / (n * px * 1.03), row = Math.floor((t + 0.022 * Math.sin(t * Math.PI)) * n), col = Math.floor((x - 25) / px);
      if (row >= 0 && row < n && col >= 0 && col < n && dark[row * n + col]) g[y * w + x] = 40;
    }
    const [qr] = [...straighten({ g, w, h }, cornerSquares(g, w, h))], t = otsuThreshold(qr.squares);
    expect(qr.n).toBe(n);
    expect([...qr.squares].filter((v, i) => (v <= t) !== dark[i]).length).toBe(0);
    expect([...drawSquares(qr, otsuThreshold)][0].w).toBe((n + 8) * 4);
  });
  it('gives nothing for a page without corner squares', () => {
    expect([...straighten({ g: new Uint8ClampedArray(10000).fill(255), w: 100, h: 100 }, [])]).toEqual([]);
  });
});
