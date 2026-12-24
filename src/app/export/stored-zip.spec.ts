import { strToU8, unzipSync, zipSync, ZipPassThrough } from 'fflate';
import { crc32, StoredZip } from './stored-zip';

const when = new Date(2026, 11, 24, 10, 20, 30);
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

describe('StoredZip', () => {
  it('writes byte for byte what fflate writes', async () => {
    const files = { 'stamp-list.csv': strToU8('a,b\r\n'), 'renamed/IN-KA00000000000001X.pdf': Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) % 256),
      'check/ತೆರಿಗೆ_p2.pdf': strToU8('x'), 'check/empty.pdf': new Uint8Array(0) };
    const zip = new StoredZip(when);
    for (const [name, b] of Object.entries(files)) zip.add(name, crc32(b), b.length, new File([b as BlobPart], 'x'));
    expect(same(await bytesOf(zip.blob()), zipSync(files, { level: 0, mtime: when }))).toBe(true);
  });
  it('more files than a plain ZIP can count', async () => {
    const files = Object.fromEntries(Array.from({ length: 65_600 }, (_, i) => [`${i}.txt`, Uint8Array.of(i % 256)]));
    const zip = new StoredZip(when);
    for (const [name, b] of Object.entries(files)) zip.add(name, crc32(b), b.length, b as BlobPart);
    const made = await bytesOf(zip.blob());
    expect(same(made, zipSync(files, { level: 0, mtime: when }))).toBe(true);
    expect(Object.keys(unzipSync(made)).length).toBe(65_600);
  });
  it('past 4 GB, where a file starts goes into the ZIP64 field', async () => {
    const zip = new StoredZip(when);
    zip.add('a', 1, 3e9, new Uint8Array(0)); zip.add('b', 2, 3e9, new Uint8Array(0)); zip.add('c', 3, 5, new Uint8Array(5)); // the first two only claim their size
    const tail = await bytesOf(zip.blob()), v = new DataView(tail.buffer), end = tail.length - 22, start = 2 * 31 + 36; // the list of contents
    const c = start + 2 * 47;
    expect([v.getUint32(c, true).toString(16), v.getUint16(c + 6, true), v.getUint32(c + 42, true), v.getUint16(c + 30, true)]).toEqual(['2014b50', 45, 0xffffffff, 12]);
    expect([v.getUint16(c + 47, true), v.getUint16(c + 49, true), Number(v.getBigUint64(c + 51, true))]).toEqual([1, 8, 6e9 + 62]);
    expect([v.getUint32(end - 76, true).toString(16), v.getUint32(end - 20, true).toString(16)]).toEqual(['6064b50', '7064b50']);
    expect([Number(v.getBigUint64(end - 76 + 32, true)), Number(v.getBigUint64(end - 76 + 48, true))]).toEqual([3, 6e9 + 98]);
  });
});

describe('crc32', () => {
  it('is the same check number fflate computes, at any length', () => {
    for (const n of [0, 1, 3, 4, 7, 8, 9, 4096, 100_003]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 31 + n) % 256), f = new ZipPassThrough('x');
      f.ondata = () => {}; f.push(b, true);
      expect(crc32(b)).toBe(f.crc >>> 0);
    }
  });
});
