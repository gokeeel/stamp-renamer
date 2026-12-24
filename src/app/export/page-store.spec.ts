import { PDFDocument, PDFName } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { StampRow } from '../engine/batch';
import { removeOld } from './page-store';
import { toZip } from './zip';

/** The browser's private files, as far as the ZIP uses them: the test runner has none. */
class Dir {
  readonly kind = 'directory';
  readonly all = new Map<string, Dir | Page>();
  constructor(readonly name = '', private readonly full = false) {}
  async getDirectoryHandle(name: string) { const d = new Dir(name, this.full); this.all.set(name, d); return d; }
  async getFileHandle(name: string) { const f = new Page(name, this.full); this.all.set(name, f); return f; }
  async removeEntry(name: string) { this.all.delete(name); }
  async *entries() { yield* this.all; }
  async *values() { yield* this.all.values(); }
}
class Page {
  readonly kind = 'file';
  bytes = new Uint8Array();
  constructor(readonly name: string, private readonly full = false, public at = Date.now()) {}
  async createWritable() {
    return { close: async () => {}, write: async (b: Uint8Array) => {
      if (this.full) throw new DOMException('The operation would exceed the quota', 'QuotaExceededError');
      const both = new Uint8Array(this.bytes.length + b.length);
      both.set(this.bytes); both.set(b, this.bytes.length);
      this.bytes = both;
    } };
  }
  async getFile() { return new File([this.bytes as BlobPart], this.name, { lastModified: this.at }); }
}
const use = (root?: Dir) => Object.defineProperty(navigator, 'storage', { value: root && { getDirectory: async () => root }, configurable: true });
const pagesIn = (root: Dir) => [...root.all.values()].flatMap((d) => [...(d as Dir).all.values()] as Page[]);

const row = (p: Partial<StampRow>): StampRow => ({
  id: 1, file: 'x.pdf', path: 'x.pdf', page: 1, pages: 1, number: '', numberType: '', system: '', state: '',
  readFrom: '', status: 'Renamed', note: '', newName: '', fields: {}, ...p,
});
/** A PDF with a scan of `size` bytes on each page. */
const pdf = async (pages: number, size: number) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage().node.set(PDFName.of('Scan'), doc.context.register(doc.context.stream(new Uint8Array(size).fill(i + 1))));
  return new File([await doc.save() as BlobPart], 'x.pdf');
};
const rowsOf = (path: string, pages: number) => Array.from({ length: pages }, (_, i) => row({ path, page: i + 1, pages, newName: `renamed/${path}-${i + 1}.pdf` }));

describe('pages cut out of longer PDFs', () => {
  afterEach(() => use());

  it('wait on disk, as browsers refuse more than about 500 MB of them in memory; whole files stay where they are', async () => {
    const root = new Dir(); use(root);
    const files = new Map([['a', await pdf(1, 10)], ['b', await pdf(3, 1000)], ['c', await pdf(1, 10)], ['d', await pdf(2, 1000)]]);
    const rows = [...rowsOf('a', 1), ...rowsOf('b', 3), ...rowsOf('c', 1), ...rowsOf('d', 2)];
    const zip = unzipSync(new Uint8Array(await (await toZip(rows, files)).arrayBuffer()));
    expect(Object.keys(zip)).toEqual(['stamp-list.csv', ...rows.map((r) => r.newName)]);
    const cut = rows.filter((r) => r.pages > 1).map((r) => zip[r.newName]);
    for (const bytes of cut) expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(pagesIn(root).reduce((n, p) => n + p.bytes.length, 0)).toBe(cut.reduce((n, b) => n + b.length, 0));
  });
  it('are written about 32 MB at a time: page by page takes two to three times as long', async () => {
    const root = new Dir(); use(root);
    const rows = rowsOf('b', 5), zip = unzipSync(new Uint8Array(await (await toZip(rows, new Map([['b', await pdf(5, 12e6)]]))).arrayBuffer()));
    expect(pagesIn(root).map((p) => Math.round(p.bytes.length / 12e6))).toEqual([3, 2]);
    expect(rows.map((r) => zip[r.newName][6e6])).toEqual([1, 2, 3, 4, 5]); // the middle of each page's scan
  });
  it('do not fit on a full disk: says so, and leaves nothing behind', async () => {
    const root = new Dir('', true); use(root);
    await expect(toZip(rowsOf('b', 2), new Map([['b', await pdf(2, 1000)]]))).rejects.toThrow('not enough free space');
    expect(root.all.size).toBe(0);
  });
  it('go half an hour later; not those of a ZIP just started or still being made, nor files of anything else', async () => {
    const root = new Dir(), now = Date.now(), old = now - 31 * 60_000, real = globalThis.setTimeout, waits: number[] = []; use(root);
    const zip = (name: string, ...times: number[]) => { const d = new Dir(name); times.forEach((t, i) => d.all.set(`${i}`, new Page(`${i}`, false, t))); root.all.set(name, d); };
    zip(`zip-${old}-done`, old, old); zip(`zip-${old}-long`, old, now - 5000); zip(`zip-${now}-new`); zip('other', old);
    globalThis.setTimeout = ((_: unknown, ms: number) => waits.push(ms)) as unknown as typeof setTimeout;
    try { await removeOld(); } finally { globalThis.setTimeout = real; }
    expect([...root.all.keys()]).toEqual([`zip-${old}-long`, `zip-${now}-new`, 'other']);
    expect(waits).toEqual([30 * 60_000]); // looks again for the two that are left
  });
  it('are no trouble where the browser has no private files', async () => {
    use();
    await removeOld();
    const zip = unzipSync(new Uint8Array(await (await toZip(rowsOf('b', 2), new Map([['b', await pdf(2, 1000)]]))).arrayBuffer()));
    expect(Object.keys(zip)).toHaveLength(3);
  });
});
