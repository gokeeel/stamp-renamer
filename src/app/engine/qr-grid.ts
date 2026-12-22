// Straightens a dense QR whose squares drifted off an even grid (a feeder scanner stretches the paper unevenly). Plain
// readers then sample the wrong square and fail the checksum, even at 400 dpi on a clean print.
type Grey = { g: Uint8ClampedArray; w: number; h: number };
interface Corner { x: number; y: number; m: number }

/** Row/column of the alignment patterns' centres for a QR of n x n squares (ISO 18004, Annex E). */
export function alignmentCentres(n: number): number[] {
  const v = (n - 17) / 4;
  if (v < 2) return [];
  const count = Math.floor(v / 7) + 2, step = v === 32 ? 26 : Math.ceil((n - 13) / (2 * count - 2)) * 2;
  return [6, ...Array.from({ length: count - 1 }, (_, i) => n - 7 - (count - 2 - i) * step)];
}

/** A pattern of concentric square rings: +1 = light, -1 = dark, by distance from the centre. */
const rings = (signs: number[]) => {
  const out: [dx: number, dy: number, sign: number][] = [], r = signs.length - 1;
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) out.push([x, y, signs[Math.max(Math.abs(x), Math.abs(y))]]);
  return out;
};
const FINDER = rings([-1, -1, 1, -1]), ALIGN = rings([-1, 1, -1]);

/**
 * Reads a QR's squares off a grey cut-out, following its own fixed marks: the three corner squares, the alternating
 * timing line (which gives the size), and every alignment pattern, each searched near where its neighbours put it.
 * Yields the grey level of each of the n x n squares, for each QR whose marks are there.
 */
export function* straighten({ g, w, h }: Grey, corners: Corner[]): Generator<{ squares: Uint8ClampedArray; n: number }> {
  const at = (x: number, y: number) => { // bilinear
    x = Math.min(w - 1.001, Math.max(0, x)); y = Math.min(h - 1.001, Math.max(0, y));
    const i = x | 0, j = y | 0, u = x - i, v = y - j, k = j * w + i;
    return (g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + w] * (1 - u) + g[k + w + 1] * u) * v;
  };
  // Three corner squares at a right angle, upright (a page is read upright): top left, top right, bottom left.
  const near = (p: Corner, q: Corner) => q.m / p.m > 0.6 && q.m / p.m < 1.6;
  // Two are enough: the third is searched where they put it (blur often spoils one corner's 1:1:3:1:1 run).
  const trios: [Corner, Corner, Corner][] = [];
  for (const p of corners) for (const q of corners) {
    const dx = q.x - p.x, dy = q.y - p.y, m = (p.m + q.m) / 2;
    if (!near(p, q) || Math.max(Math.abs(dx), Math.abs(dy)) < 14 * m || Math.max(Math.abs(dx), Math.abs(dy)) > 175 * m) continue;
    if (dx > 0 && Math.abs(dy) < 0.05 * dx) trios.push([p, q, { x: p.x - dy, y: p.y + dx, m }]);
    else if (dy > 0 && Math.abs(dx) < 0.05 * dy) trios.push([p, { x: p.x + dy, y: p.y - dx, m }, q]);
    else if (dy > 0 && dx < 0 && -dx / dy > 0.9 && -dx / dy < 1.1) trios.push([{ x: q.x, y: p.y, m }, p, q]); // top right and bottom left
  }
  const tried: Corner[] = [];
  for (const [a, b, c] of trios) {
    const m = a.m;
    /** Best place for a pattern within `reach` squares of (x, y); score = how much lighter its light squares are. */
    const find = (pattern: typeof FINDER, x: number, y: number, mx: number, my: number, reach: number) => {
      let best = { x, y, score: -1 };
      for (const [span, step] of reach > 2 ? [[reach, 0.5], [0.5, 0.125]] : [[reach, 0.25], [0.25, 0.0625]]) {
        const { x: cx, y: cy } = best;
        for (let j = -span; j <= span; j += step) for (let i = -span; i <= span; i += step) {
          let s = 0, light = 0;
          const px = cx + i * mx, py = cy + j * my;
          for (const [dx, dy, sign] of pattern) { s += sign > 0 ? at(px + dx * mx, py + dy * my) : 0; light += sign > 0 ? 1 : 0; }
          let d = 0;
          for (const [dx, dy, sign] of pattern) if (sign < 0) d += at(px + dx * mx, py + dy * my);
          const score = s / light - d / (pattern.length - light);
          if (score > best.score) best = { x: px, y: py, score };
        }
      }
      return best;
    };
    const [A, B, C] = [a, b, c].map((p) => find(FINDER, p.x, p.y, m, m, 5));
    if (Math.min(A.score, B.score, C.score) < 40) continue; // not three corner squares
    if (tried.some((t) => Math.hypot(t.x - A.x, t.y - A.y) < 2 * m)) continue; // the same QR from another pair
    tried.push({ x: A.x, y: A.y, m });
    // Size: the timing line between the corner squares alternates once per square, so the right size scores highest.
    let n = 0, top = 20;
    const guess = Math.round(((B.x - A.x + C.y - A.y) / 2 / m + 7 - 17) / 4) * 4 + 17;
    for (let k = Math.max(21, guess - 16); k <= Math.min(177, guess + 16); k += 4) {
      let s = 0;
      for (let i = 8; i <= k - 9; i++) {
        const t = (i - 3) / (k - 7), sign = i % 2 ? 1 : -1;
        s += sign * at(A.x + (B.x - A.x) * t + (C.x - A.x) * 3 / (k - 7), A.y + (B.y - A.y) * t + (C.y - A.y) * 3 / (k - 7));
        s += sign * at(A.x + (C.x - A.x) * t + (B.x - A.x) * 3 / (k - 7), A.y + (C.y - A.y) * t + (B.y - A.y) * 3 / (k - 7));
      }
      s /= k - 16;
      if (s > top) { top = s; n = k; }
    }
    if (!n) continue;
    // An even grid from the corners, then how far each alignment pattern sits off it.
    const X = [(B.x - A.x) / (n - 7), (C.x - A.x) / (n - 7)], Y = [(B.y - A.y) / (n - 7), (C.y - A.y) / (n - 7)];
    const even = (col: number, row: number) => ({ x: A.x + X[0] * (col - 3) + X[1] * (row - 3), y: A.y + Y[0] * (col - 3) + Y[1] * (row - 3) });
    const pos = alignmentCentres(n), k = pos.length, off = pos.map(() => pos.map(() => ({ x: 0, y: 0 })));
    for (let r = 0; r < k; r++) for (let q = 0; q < k; q++) {
      const corner = (r === 0 && (q === 0 || q === k - 1)) || (q === 0 && r === k - 1);
      if (corner) continue; // a corner square sits there: on the even grid by definition
      const from = [r ? off[r - 1][q] : null, q ? off[r][q - 1] : null].filter((o) => !!o);
      const start = { x: from.reduce((s, o) => s + o.x, 0) / from.length, y: from.reduce((s, o) => s + o.y, 0) / from.length };
      const e = even(pos[q], pos[r]), hit = find(ALIGN, e.x + start.x, e.y + start.y, X[0], Y[1], 1.25);
      off[r][q] = hit.score > 25 ? { x: hit.x - e.x, y: hit.y - e.y } : start;
    }
    const cell = (v: number) => { let i = 0; while (i < k - 2 && v > pos[i + 1]) i++; return [i, k > 1 ? (v - pos[i]) / (pos[i + 1] - pos[i]) : 0]; };
    const centre = (col: number, row: number) => {
      const e = even(col, row);
      if (k > 1) {
        const [i, u] = cell(col), [j, v] = cell(row);
        const mix = (f: 'x' | 'y') => (off[j][i][f] * (1 - u) + off[j][i + 1][f] * u) * (1 - v) + (off[j + 1][i][f] * (1 - u) + off[j + 1][i + 1][f] * u) * v;
        e.x += mix('x'); e.y += mix('y');
      }
      return e;
    };
    // Between the marks the drift still wanders by a fraction of a square: each 8 x 8 block shifts to where its squares
    // stand out most (sampled at their middles they are plainly dark or light; at an edge, grey), then blends into the next.
    const size = 8, blocks = Math.ceil(n / size), shift: { x: number; y: number }[] = [];
    for (let br = 0; br < blocks; br++) for (let bc = 0; bc < blocks; bc++) {
      const cells = [];
      for (let r = Math.max(0, br * size - 2); r < Math.min(n, br * size + size + 2); r++)
        for (let c = Math.max(0, bc * size - 2); c < Math.min(n, bc * size + size + 2); c++) cells.push(centre(c, r));
      let best = { x: 0, y: 0, spread: -1 };
      for (let j = -0.45; j <= 0.46; j += 0.15) for (let i = -0.45; i <= 0.46; i += 0.15) {
        let sum = 0, squares = 0;
        for (const p of cells) { const v = at(p.x + i * X[0], p.y + j * Y[1]); sum += v; squares += v * v; }
        const spread = (squares / cells.length - (sum / cells.length) ** 2) * (1 - 0.1 * Math.hypot(i, j)); // a tie stays put
        if (spread > best.spread) best = { x: i * X[0], y: j * Y[1], spread };
      }
      shift.push(best);
    }
    const squares = new Uint8ClampedArray(n * n);
    for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
      const e = centre(col, row), d = 0.2; // the middle of the square, away from its blurred edges
      const fc = Math.min(blocks - 1, Math.max(0, (col + 0.5) / size - 0.5)), fr = Math.min(blocks - 1, Math.max(0, (row + 0.5) / size - 0.5));
      const i = Math.min(blocks - 2, fc | 0), j = Math.min(blocks - 2, fr | 0), u = fc - i, v = fr - j;
      const mix = (f: 'x' | 'y') => (shift[j * blocks + i][f] * (1 - u) + shift[j * blocks + i + 1][f] * u) * (1 - v)
        + (shift[(j + 1) * blocks + i][f] * (1 - u) + shift[(j + 1) * blocks + i + 1][f] * u) * v;
      e.x += mix('x'); e.y += mix('y');
      squares[row * n + col] = (2 * at(e.x, e.y) + at(e.x - d * X[0], e.y) + at(e.x + d * X[0], e.y) + at(e.x, e.y - d * Y[1]) + at(e.x, e.y + d * Y[1])) / 6;
    }
    yield { squares, n };
  }
}

/**
 * The squares as clean black/white pictures, 4 px each with the white margin a QR needs, to try in turn: as read, then
 * with each square's neighbours subtracted (print and scan blur leak them into it). The corner squares and timing lines
 * are the same in every QR, so they are drawn as they should be: the reader's "pure" mode needs them exact.
 */
export function* drawSquares({ squares, n }: { squares: Uint8ClampedArray; n: number }, threshold: (g: Uint8ClampedArray) => number): Generator<Grey> {
  const s = 4, w = (n + 8) * s;
  for (const sharpen of [0, 0.5, 1]) {
    const v = squares.map((x, i) => {
      const r = Math.floor(i / n), c = i % n;
      const around = [r ? squares[i - n] : x, r < n - 1 ? squares[i + n] : x, c ? squares[i - 1] : x, c < n - 1 ? squares[i + 1] : x];
      return x + sharpen * (x - (around[0] + around[1] + around[2] + around[3]) / 4);
    });
    const t = threshold(v), g = new Uint8ClampedArray(w * w).fill(255);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!(fixedMark(r, c, n) ?? v[r * n + c] <= t)) continue;
      for (let y = 0; y < s; y++) g.fill(0, ((r + 4) * s + y) * w + (c + 4) * s, ((r + 4) * s + y) * w + (c + 5) * s);
    }
    yield { g, w, h: w };
  }
}

/** Dark (true) or light (false) where every QR of this size has the same mark; undefined for data squares. */
function fixedMark(r: number, c: number, n: number): boolean | undefined {
  for (const [y, x] of [[3, 3], [3, n - 4], [n - 4, 3]]) {
    const d = Math.max(Math.abs(r - y), Math.abs(c - x));
    if (d <= 4) return d !== 2 && d !== 4;
  }
  return r === 6 ? c % 2 === 0 : c === 6 ? r % 2 === 0 : undefined;
}
