import { correct, knownBytes } from './qr-decode';

// A Reed-Solomon encoder over the same field, to make blocks to damage.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function encode(data: Uint8Array, ecc: number): Uint8Array {
  let g = [1];
  for (let i = 0; i < ecc; i++) g = [...g, 0].map((c, k) => c ^ (k ? mul(g[k - 1], EXP[i]) : 0));
  const rest = new Uint8Array(data.length + ecc);
  rest.set(data);
  for (let i = 0; i < data.length; i++) if (rest[i]) { const c = rest[i]; g.forEach((v, k) => { rest[i + k] ^= mul(c, v); }); }
  const out = new Uint8Array(data.length + ecc);
  out.set(data);
  out.set(rest.slice(data.length), data.length);
  return out;
}
const block = () => encode(Uint8Array.from({ length: 113 }, (_, i) => (i * 37 + 11) % 256), 28);
const damage = (b: Uint8Array, places: number[]) => places.forEach((i) => { b[i] ^= 0x5a; });
const places = (count: number) => Array.from({ length: count }, (_, i) => i * 5);

describe('QR error correction', () => {
  it('repairs 12 unnoticed errors, and 22 when they are pointed out', () => {
    const a = block(), b = block(), good = block();
    damage(a, places(12));
    expect(correct(a, 28, [])).toBe(true);
    expect(a).toEqual(good);
    damage(b, places(22));
    expect(correct(b, 28, places(22))).toBe(true);
    expect(b).toEqual(good);
  });

  it('gives up, leaving the block alone, when there is too much damage', () => {
    const b = block();
    damage(b, places(20));
    const before = b.slice();
    expect(correct(b, 28, [])).toBe(false);
    expect(b).toEqual(before);
  });
});

describe('knownBytes', () => {
  const payload = (tail: string) => 'ES01' + 'H'.repeat(40) + tail.padEnd(20, tail);
  it('knows the header, the shared start and the padding', () => {
    const [known] = knownBytes([payload('a'), payload('b'), payload('c')], 19);
    // byte mode (0100), then a 16-bit length of 64, then "ES01"
    expect([0, 1, 2, 3].map((i) => known.get(i))).toEqual([0x40, 0x04, 0x04, 0x55]);
    expect(known.has(50)).toBe(false); // the part that differs
    expect([known.get(67), known.get(68), known.get(794)]).toEqual([236, 17, 17]); // padding to the end of version 19-L
    expect(known.has(795)).toBe(false);
  });

  it('does not trust the end of the shared start, which may agree by chance', () => {
    const [known] = knownBytes([payload('a'), payload('b'), payload('c')], 19);
    // 3 header bytes, then 44 shared characters: the last 8 are left to the error correction
    expect([known.has(30), known.has(40)]).toEqual([true, false]);
  });

  it('knows nothing from fewer than three different payloads, or for a size it has no table for', () => {
    expect(knownBytes([payload('a'), payload('b'), payload('b')], 19)).toEqual([]);
    expect(knownBytes([payload('a'), payload('b'), payload('c')], 7)).toEqual([]);
  });
});
