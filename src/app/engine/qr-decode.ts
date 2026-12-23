// The last resort for a dense SHCIL QR that zxing cannot read: our own decoder for the squares that straighten() samples.
// Two things it can do that a general reader cannot: tell the error correction which squares are unclear (an "erasure"
// costs half what an unnoticed error does), and fill in the bytes that must be the same as in the stamps already read
// in this batch, so that they need no repair at all. It never decides on its own that a result is right: the caller's
// accept() (SHCIL's gzip checksum) does.
import { cornerSquares, otsuThreshold, upscale } from './image';
import { alignmentCentres, straighten } from './qr-grid';

// Reed-Solomon over GF(256), QR's polynomial.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a: number, b: number) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0);
const evalAt = (p: number[], x: number) => p.reduceRight((s, c) => mul(s, x) ^ c, 0); // p[i] is the coefficient of x^i
const product = (a: number[], b: number[], len: number) => {
  const o = new Array<number>(len).fill(0);
  a.forEach((x, i) => b.forEach((y, j) => { if (i + j < len) o[i + j] ^= mul(x, y); }));
  return o;
};
const syndromes = (block: Uint8Array, ecc: number) => Array.from({ length: ecc }, (_, i) => block.reduce((s, c) => mul(s, EXP[i]) ^ c, 0));

/** Corrects a block in place, or returns false. spare check symbols stay unused, against a wrong "correction". */
export function correct(block: Uint8Array, ecc: number, erased: number[], spare = 4): boolean {
  const N = block.length, S = syndromes(block, ecc), f = erased.length;
  if (S.every((s) => !s)) return true;
  let G = [1];
  for (const j of erased) G = product(G, [1, EXP[N - 1 - j]], G.length + 1);
  const U = product(G, S, ecc).slice(f);
  let C = [1], B = [1], L = 0, m = 1, b = 1;
  for (let n = 0; n < U.length; n++) {
    let d = U[n];
    for (let i = 1; i <= L; i++) d ^= mul(C[i] ?? 0, U[n - i]);
    if (!d) { m++; continue; }
    const T = [...C], k = div(d, b);
    B.forEach((v, i) => { C[i + m] = (C[i + m] ?? 0) ^ mul(k, v); });
    for (let i = 0; i < C.length; i++) C[i] ??= 0;
    if (2 * L <= n) { L = n + 1 - L; B = T; b = d; m = 1; } else m++;
  }
  if (2 * L + f > ecc - spare) return false;
  const lambda = product(C.slice(0, L + 1), G, L + f + 1), omega = product(S, lambda, ecc);
  const deriv = lambda.slice(1).map((c, i) => (i % 2 ? 0 : c)), fixed = block.slice();
  let roots = 0;
  for (let j = 0; j < N; j++) {
    const X = EXP[N - 1 - j], inv = EXP[255 - LOG[X]];
    if (evalAt(lambda, inv)) continue;
    roots++;
    const dv = evalAt(deriv, inv);
    if (!dv) return false;
    fixed[j] ^= mul(X, div(evalAt(omega, inv), dv));
  }
  if (roots !== L + f || syndromes(fixed, ecc).some((s) => s)) return false;
  block.set(fixed);
  return true;
}

// Error-correction blocks per version and level (ISO 18004): [check symbols a block, blocks, data symbols in the short
// blocks, how many blocks hold one more]. Only the two sizes seen on SHCIL stamps; add rows for others.
type Blocks = [ecc: number, count: number, short: number, longer: number];
type Level = 'L' | 'M' | 'Q' | 'H';
const TABLE: Record<number, Record<Level, Blocks>> = {
  19: { L: [28, 7, 113, 4], M: [26, 14, 44, 11], Q: [26, 21, 21, 4], H: [26, 25, 13, 16] },
  20: { L: [28, 8, 107, 5], M: [26, 16, 41, 13], Q: [30, 20, 24, 5], H: [28, 25, 15, 10] },
};
const LEVELS: Level[] = ['M', 'L', 'H', 'Q']; // by the format information's two level bits
const MASKS: ((r: number, c: number) => number)[] = [
  (r, c) => (r + c) % 2, (r) => r % 2, (_, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2,
  (r, c) => (r * c) % 2 + (r * c) % 3, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2,
];
const FORMATS = Array.from({ length: 32 }, (_, d) => {
  let r = d << 10;
  for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
  return ((d << 10) | r) ^ 0x5412;
});

/** Which squares of an n x n QR carry data (all but its fixed patterns and format/version marks). */
export function dataSquares(n: number): (r: number, c: number) => boolean {
  const fixed = new Uint8Array(n * n);
  const box = (r: number, c: number, h: number, w: number) => { for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) fixed[y * n + x] = 1; };
  box(0, 0, 9, 9); box(0, n - 8, 9, 8); box(n - 8, 0, 8, 9); box(6, 0, 1, n); box(0, 6, n, 1);
  const p = alignmentCentres(n), last = p[p.length - 1];
  for (const r of p) for (const c of p) if (!((r === 6 && c === 6) || (r === 6 && c === last) || (r === last && c === 6))) box(r - 2, c - 2, 5, 5);
  if ((n - 17) / 4 >= 7) { box(0, n - 11, 6, 3); box(n - 11, 0, 3, 6); }
  return (r, c) => !fixed[r * n + c];
}

const SPARE = 8;
/**
 * The bytes of a byte-mode message that are known in advance, by their place in the message: the header, the start
 * that every earlier payload shares, and the padding. One map for each payload length seen. Needs three different
 * payloads (with fewer, "shared" would include what is particular to one stamp). version >= 10: a 16-bit length.
 */
export function knownBytes(payloads: string[], version: number): Map<number, number>[] {
  const table = TABLE[version];
  if (!table || new Set(payloads).size < 3) return [];
  const [, count, short, longer] = table.L, capacity = count * short + longer;
  let prefix = payloads[0];
  for (const t of payloads) while (!t.startsWith(prefix)) prefix = prefix.slice(0, -1);
  // The last few shared characters can agree by chance among a handful of stamps, and one wrong "known" byte sinks a
  // page that is only just repairable (seen on a real scan): they are not trusted.
  prefix = prefix.slice(0, -SPARE);
  return [...new Set(payloads.map((t) => t.length))].filter((length) => length + 3 <= capacity).map((length) => {
    const bits: number[] = [], sure: boolean[] = [];
    const put = (value: number, width: number, known: boolean) => { for (let i = width - 1; i >= 0; i--) { bits.push((value >> i) & 1); sure.push(known); } };
    put(4, 4, true); // byte mode
    put(length, 16, true);
    for (const ch of prefix) put(ch.charCodeAt(0), 8, true);
    put(0, 8 * (length - prefix.length), false);
    put(0, 4, true); // terminator; 4 + 16 + 8n + 4 bits end on a whole byte
    const known = new Map<number, number>();
    for (let i = 0; i * 8 < bits.length; i++) if (sure.slice(i * 8, i * 8 + 8).every(Boolean)) known.set(i, bits.slice(i * 8, i * 8 + 8).reduce((a, x) => a * 2 + x, 0));
    for (let i = bits.length / 8, pad = 236; i < capacity; i++, pad = pad === 236 ? 17 : 236) known.set(i, pad);
    return known;
  });
}

/**
 * The text of an n x n QR whose squares' grey levels are given, or undefined. level(r, c) is the black/white level there:
 * a square near it is unclear, and is offered to the error correction as an erasure. known: see knownBytes().
 */
export function decodeSquares(squares: Uint8ClampedArray, n: number, level: (r: number, c: number) => number, known?: Map<number, number>): string | undefined {
  const version = (n - 17) / 4, table = TABLE[version];
  if (!table) return;
  const dark = (r: number, c: number) => (squares[r * n + c] <= level(r, c) ? 1 : 0), data = dataSquares(n);
  const at = [...[0, 1, 2, 3, 4, 5, 7, 8].map((c) => [8, c]), ...[7, 5, 4, 3, 2, 1, 0].map((r) => [r, 8])];
  const read = at.reduce((s, [r, c]) => (s << 1) | dark(r, c), 0);
  const formats = FORMATS.map((code, d) => [d, (read ^ code).toString(2).split('1').length - 1]).sort((a, b) => a[1] - b[1]).slice(0, 2);
  for (const [d] of formats) {
    const mask = MASKS[d & 7], [ecc, count, short, longer] = table[LEVELS[d >> 3]], bytes: number[] = [], sure: number[] = [];
    let value = 0, bits = 0, weakest = 1e9, up = true;
    for (let right = n - 1; right > 0; right -= 2, up = !up) {
      if (right === 6) right--;
      for (let k = 0; k < n; k++) for (const c of [right, right - 1]) {
        const r = up ? n - 1 - k : k;
        if (!data(r, c)) continue;
        value = (value << 1) | (dark(r, c) ^ (mask(r, c) ? 0 : 1));
        weakest = Math.min(weakest, Math.abs(squares[r * n + c] - level(r, c)));
        if (++bits === 8) { bytes.push(value); sure.push(weakest); value = 0; bits = 0; weakest = 1e9; }
      }
    }
    const length = Array.from({ length: count }, (_, i) => short + (i >= count - longer ? 1 : 0));
    const blocks = length.map((l) => ({ b: new Uint8Array(l + ecc), s: new Array<number>(l + ecc) }));
    let p = 0;
    for (let i = 0; i <= short; i++) for (let k = 0; k < count; k++) if (i < length[k]) { blocks[k].b[i] = bytes[p]; blocks[k].s[i] = sure[p++]; }
    for (let i = 0; i < ecc; i++) for (let k = 0; k < count; k++) { blocks[k].b[length[k] + i] = bytes[p]; blocks[k].s[length[k] + i] = sure[p++]; }
    let offset = 0;
    const repaired = blocks.every(({ b, s }, k) => {
      for (let i = 0; known && i < length[k]; i++) {
        const v = known.get(offset + i);
        if (v !== undefined) { b[i] = v; s[i] = 1e9; }
      }
      offset += length[k];
      const order = [...s.keys()].sort((a, z) => s[a] - s[z]);
      return [0, 0.2, 0.35, 0.5, 0.65, 0.78].some((share) => correct(b, ecc, order.slice(0, Math.min(ecc - 6, Math.round(share * ecc)))));
    });
    if (repaired) return message(blocks.flatMap(({ b }, k) => [...b.slice(0, length[k])]), version);
  }
  return;
}

/** The data codewords as text: byte, numeric and alphanumeric segments. */
function message(all: number[], version: number): string {
  let pos = 0, text = '';
  const take = (width: number) => { let v = 0; for (let i = 0; i < width; i++, pos++) v = v * 2 + ((all[pos >> 3] >> (7 - (pos & 7))) & 1); return v; };
  const ALPHA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  while (pos + 4 <= all.length * 8) {
    const mode = take(4);
    if (mode === 4) for (let k = take(version < 10 ? 8 : 16); k; k--) text += String.fromCharCode(take(8));
    else if (mode === 1) {
      let k = take(version < 27 ? 12 : 14);
      for (; k >= 3; k -= 3) text += String(take(10)).padStart(3, '0');
      if (k) text += String(take(k === 2 ? 7 : 4)).padStart(k, '0');
    } else if (mode === 2) {
      let k = take(version < 27 ? 11 : 13);
      for (; k >= 2; k -= 2) { const v = take(11); text += ALPHA[Math.floor(v / 45)] + ALPHA[v % 45]; }
      if (k) text += ALPHA[take(6)];
    } else if (mode === 7) take(8); // ECI marker
    else break;
  }
  return text;
}

/**
 * Tries every QR that can be followed in the cut-outs, at both sizes, with three sharpenings and four black/white levels,
 * with and without the known bytes, until accept() takes a text or the time is up.
 */
export async function readDense(cuts: { g: Uint8ClampedArray; w: number; h: number }[], payloads: string[],
  accept: (text: string) => Promise<boolean>, until: number): Promise<string | undefined> {
  for (const cut of cuts) for (const scale of [1, 2]) {
    const g = scale === 1 ? cut.g : upscale(cut.g, cut.w, cut.h, scale), w = cut.w * scale, h = cut.h * scale, t = otsuThreshold(g);
    const corners = [t, t - 25, t + 25].flatMap((v) => cornerSquares(g, w, h, v)).slice(0, 60);
    for (const { squares, n } of straighten({ g, w, h }, corners)) {
      if (!TABLE[(n - 17) / 4]) continue;
      const knowns = [undefined, ...knownBytes(payloads, (n - 17) / 4)];
      for (const sharpen of [0, 0.5, 1]) {
        const v = sharpen ? squares.map((x, i) => {
          const r = Math.floor(i / n), c = i % n;
          return x + sharpen * (x - ((r ? squares[i - n] : x) + (r < n - 1 ? squares[i + n] : x) + (c ? squares[i - 1] : x) + (c < n - 1 ? squares[i + 1] : x)) / 4);
        }) : squares;
        const global = otsuThreshold(v), local = new Float32Array(n * n); // local: the 9 x 9 neighbourhood, for shading
        for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
          let sum = 0, k = 0;
          for (let y = Math.max(0, r - 4); y <= Math.min(n - 1, r + 4); y++) for (let x = Math.max(0, c - 4); x <= Math.min(n - 1, c + 4); x++) { sum += v[y * n + x]; k++; }
          local[r * n + c] = (sum / k + global) / 2;
        }
        for (const level of [() => global, (r: number, c: number) => local[r * n + c], () => global - 15, () => global + 15]) {
          for (const known of knowns) {
            const text = decodeSquares(v, n, level, known);
            if (text !== undefined && await accept(text)) return text;
          }
          if (performance.now() > until) return;
        }
      }
    }
  }
  return;
}
