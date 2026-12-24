import { strToU8 } from 'fflate';

/** The most a plain ZIP field can hold; beyond it the number goes into the longer ZIP64 fields. */
const MAX = 0xffffffff;

type Field = [value: number, bytes: number];
/** Numbers one after the other, lowest byte first, as ZIP wants them. */
const pack = (...fields: Field[]) => Uint8Array.from(fields.flatMap(([v, n]) => Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** (8 * i)) % 256)));

/**
 * Puts a ZIP together from pieces, uncompressed (PDFs are compressed already). A piece may be a file on disk: the ZIP then
 * points to it instead of holding a copy, so thousands of scans need next to no memory. fflate's zipSync holds every file
 * twice, and its streaming Zip leaves the sizes out of the file headers, which not every unzip program accepts.
 */
export class StoredZip {
  private readonly parts: BlobPart[] = [];
  /** The list of contents, which goes at the end. */
  private readonly list: Uint8Array[] = [];
  private count = 0;
  private at = 0;
  private readonly when: Field[];

  constructor(now = new Date()) {
    this.when = [[now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, 2], [now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate(), 2]];
  }

  add(name: string, crc: number, size: number, data: BlobPart): void {
    const text = strToU8(name), far = this.at >= MAX;
    // Same in both places: UTF-8 name or not, stored, time, date, check number, size packed and unpacked, length of the name.
    const about: Field[] = [[text.length === name.length ? 0 : 0x800, 2], [0, 2], ...this.when, [crc, 4], [size, 4], [size, 4], [text.length, 2]];
    const head = pack([0x04034b50, 4], [20, 2], ...about, [0, 2]);
    this.parts.push(head as BlobPart, text as BlobPart, data);
    this.list.push(pack([0x02014b50, 4], [20, 2], [far ? 45 : 20, 2], ...about, [far ? 12 : 0, 2], [0, 10], [far ? MAX : this.at, 4]), text);
    if (far) this.list.push(pack([1, 2], [8, 2], [this.at, 8]));
    this.at += head.length + text.length + size;
    this.count++;
  }

  blob(): Blob {
    const { count, at } = this, length = this.list.reduce((n, b) => n + b.length, 0), big = count >= 0xffff || at >= MAX;
    const end = pack([0x06054b50, 4], [0, 4], ...(big ? [[0xffff, 2], [0xffff, 2], [MAX, 4], [MAX, 4]] : [[count, 2], [count, 2], [length, 4], [at, 4]]) as Field[], [0, 2]);
    const zip64 = pack([0x06064b50, 4], [44, 8], [45, 2], [45, 2], [0, 8], [count, 8], [count, 8], [length, 8], [at, 8], [0x07064b50, 4], [0, 4], [at + length, 8], [1, 4]);
    return new Blob([...this.parts, ...this.list, ...(big ? [zip64] : []), end] as BlobPart[], { type: 'application/zip' });
  }
}

const TABLE = Int32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? n >>> 1 ^ 0xedb88320 : n >>> 1; return n; });
/** The check number a ZIP keeps for each file. */
export function crc32(bytes: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ c >>> 8;
  return ~c >>> 0;
}
