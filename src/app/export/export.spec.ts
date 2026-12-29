import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs'; // the PDF reader's worker, run in the test itself (legacy: Node lacks Math.sumPrecise)
import { getDocument } from 'pdfjs-dist';
import { PDFDocument } from 'pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';
import { toCsv } from './csv';
import { columns } from './columns';
import { toZip } from './zip';
import { StampRow } from '../engine/batch';

const row = (p: Partial<StampRow>): StampRow => ({
  id: 1, file: 'x.pdf', path: 'x.pdf', page: 1, pages: 2, number: '', numberType: '', system: '', state: '',
  readFrom: '', status: 'Renamed', note: '', newName: '', fields: {}, ...p,
});

describe('toCsv', () => {
  it('starts with a BOM, quotes commas, quotes and newlines, one column per field key', () => {
    const csv = toCsv([row({ number: 'N1', fields: { first_party: 'A, "B"\nC' } }), row({ number: 'N2', fields: { grn: '9' } })]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const header = csv.slice(1).split('\r\n')[0];
    expect(header).toContain('First party');
    expect(header).toContain('GRN');
    expect(csv).toContain('"A, ""B"" C"');
  });
  it('neutralises spreadsheet formulas coming from document text', () => {
    expect(toCsv([row({ fields: { first_party: '=HYPERLINK("x")' } })])).toContain(`"'=HYPERLINK(""x"")"`);
    expect(toCsv([row({ fields: { first_party: '-2+3+cmd|x' } })])).toContain(`"'-2+3+cmd|x"`);
    expect(toCsv([row({ fields: { first_party: '＝1+1' } })])).toContain(`"'＝1+1"`);
    expect(toCsv([row({ fields: { stamp_duty: '-120' } })])).toContain(',-120');
  });
});

describe('toZip', () => {
  it('splits a 2-page PDF into renamed/ and check/ entries, one page each, plus the CSV', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(); doc.addPage();
    const file = new File([await doc.save() as BlobPart], 'x.pdf', { type: 'application/pdf' });
    const rows = [
      row({ page: 1, number: 'IN-KA00000000000001X', status: 'Renamed', newName: 'renamed/IN-KA00000000000001X.pdf' }),
      row({ page: 2, status: 'No stamp found', newName: 'check/x_p2.pdf' }),
    ];
    const zip = unzipSync(new Uint8Array(await (await toZip(rows, new Map([['x.pdf', file]]))).arrayBuffer()));
    expect(Object.keys(zip).sort()).toEqual(['check/x_p2.pdf', 'renamed/IN-KA00000000000001X.pdf', 'stamp-list.csv']);
    for (const name of ['check/x_p2.pdf', 'renamed/IN-KA00000000000001X.pdf'])
      expect((await PDFDocument.load(zip[name])).getPageCount()).toBe(1);
    expect(strFromU8(zip['stamp-list.csv'])).toContain('IN-KA00000000000001X');
  });
  it('two check files with the same name from different folders do not overwrite each other', async () => {
    const doc = await PDFDocument.create(); doc.addPage();
    const bytes = await doc.save();
    const files = new Map([['a/1.pdf', new File([bytes as BlobPart], '1.pdf')], ['b/1.pdf', new File([bytes as BlobPart], '1.pdf')]]);
    const rows = [row({ file: '1.pdf', path: 'a/1.pdf', pages: 1, status: 'No stamp found', newName: 'check/1_p1.pdf' }),
                  row({ file: '1.pdf', path: 'b/1.pdf', pages: 1, status: 'No stamp found', newName: 'check/1_p1.pdf' })];
    const zip = unzipSync(new Uint8Array(await (await toZip(rows, files)).arrayBuffer()));
    expect(Object.keys(zip).filter((k) => k.startsWith('check/')).sort()).toEqual(['check/1_p1 (2).pdf', 'check/1_p1.pdf']);
  });

  /** One PDF with many pages, and a row for each. */
  const many = async (pages: number): Promise<[StampRow[], Map<string, File>]> => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) doc.addPage();
    const rows = Array.from({ length: pages }, (_, i) => row({ page: i + 1, pages, newName: `renamed/${i + 1}.pdf` }));
    return [rows, new Map([['x.pdf', new File([await doc.save() as BlobPart], 'x.pdf')]])];
  };
  it('reads single-page files four at a time, and PDFs with more pages one by one, in the same order', async () => {
    const doc = await PDFDocument.create(); doc.addPage();
    const one = await doc.save(); doc.addPage();
    const two = await doc.save(), going: string[] = [];
    let most = 0, mostBig = 0;
    /** A file that takes a moment to read, as on a disk, and notes how many are being read at the same time. */
    class Slow extends File {
      override async arrayBuffer() {
        going.push(this.name);
        most = Math.max(most, going.length); mostBig = Math.max(mostBig, going.filter((n) => n.startsWith('big')).length);
        await new Promise((ok) => setTimeout(ok, 5));
        going.splice(going.indexOf(this.name), 1);
        return super.arrayBuffer();
      }
    }
    const names = ['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf', 'big1.pdf', 'big2.pdf', 'big3.pdf', '6.pdf', '7.pdf'];
    const files = new Map(names.map((n) => [n, new Slow([(n.startsWith('big') ? two : one) as BlobPart], n)]));
    const rows = names.flatMap((n) => (n.startsWith('big') ? [1, 2] : [1]).map((page) => row({ path: n, page, pages: n.startsWith('big') ? 2 : 1, newName: `renamed/${n}-${page}.pdf` })));
    const zip = unzipSync(new Uint8Array(await (await toZip(rows, files)).arrayBuffer()));
    expect(Object.keys(zip)).toEqual(['stamp-list.csv', ...rows.map((r) => r.newName)]);
    expect([most, mostBig]).toEqual([4, 1]);
  });
  it('names the PDF that was moved or renamed after it was read', async () => {
    const gone = new File(['%PDF'], 'x.pdf');
    gone.arrayBuffer = () => Promise.reject(new DOMException('A requested file or directory could not be found', 'NotFoundError'));
    await expect(toZip([row({ path: 'Scans/x.pdf', pages: 1, newName: 'renamed/1.pdf' })], new Map([['Scans/x.pdf', gone]]))).rejects.toThrow('Scans/x.pdf');
  });
  it('uses no timers: with another tab in front, the browser makes each of them last a second', async () => {
    const [rows, files] = await many(150), real = globalThis.setTimeout;
    let timers = 0;
    globalThis.setTimeout = ((...a: Parameters<typeof real>) => { timers++; return real(...a); }) as typeof setTimeout;
    try { await toZip(rows, files); } finally { globalThis.setTimeout = real; }
    expect(timers).toBe(0);
  });
  it('gives the page a turn after every stamp, and says how many are in', async () => {
    const [rows, files] = await many(12), said: string[] = [], seen = new Set<number>();
    let turns = 0;
    const { port1, port2 } = new MessageChannel(); // stands for the page: counts the turns it gets
    port1.onmessage = () => { turns++; port2.postMessage(0); };
    port2.postMessage(0);
    await toZip([...rows, row({ page: 0, status: 'Error', newName: '' })], files, (n, all) => { said.push(`${n} of ${all}`); seen.add(turns); });
    port1.close();
    expect(said).toEqual(rows.map((_, i) => `${i + 1} of 12`));
    expect(seen.size).toBe(12);
  });
});

describe('toZip with a PDF locked against editing (it opens without a password)', () => {
  /** Two pages that say "Stamp 1" and "Stamp 2". Made by hand, as pdf-lib cannot lock a PDF: once in the older form, and once
   *  packed (small objects compressed together), as Acrobat and most newer tools save them. */
  const LOCKED = [
    ['RC4', 'JVBERi0xLjcKJeLjz9MKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFsgMyAwIFIgNCAwIFIgXSAvQ291bnQgMiAvTWVkaWFCb3ggWyAwIDAgMjAwIDEwMCBdIC9SZXNvdXJjZXMgPDwgL0ZvbnQgPDwgL0YgNyAwIFIgPj4gPj4gPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvQ29udGVudHMgNiAwIFIgPj4KZW5kb2JqCjUgMCBvYmoKPDwgIC9MZW5ndGggMzMgPj4Kc3RyZWFtCsgdk2PLdj4xt+7Q6ioVlpSAGxdcH+5C4XT1hzEIc4Lp9AplbmRzdHJlYW0KZW5kb2JqCjYgMCBvYmoKPDwgIC9MZW5ndGggMzMgPj4Kc3RyZWFtCsg0fQG4FkBnXYlWj5w1c5AxEfa3/+tw6/AAdLRs84Vs5QplbmRzdHJlYW0KZW5kb2JqCjcgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago4IDAgb2JqCjw8IC9GaWx0ZXIgL1N0YW5kYXJkIC9WIDEgL1IgMiAvTyA8YzkyNDIyNjg3ZmFjZWU2ODZlMzczZjEwYjVjN2QwNDczODA1MzE1MmY3ZTJlZTMwZTExYzY5ZWM0NDI1NzZhYj4gL1UgPGFhNjAzYjQxM2ZmZTNlYjdiMjAwOTViYzc5ZDcyZDhjMDkyZTY0NGEwNzU5ZGMxYzdkZTU2NDVjMDJiODNmMDM+IC9QIC0xMDg0ID4+CmVuZG9iagp4cmVmCjAgOQowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA2NCAwMDAwMCBuIAowMDAwMDAwMTkzIDAwMDAwIG4gCjAwMDAwMDAyNTYgMDAwMDAgbiAKMDAwMDAwMDMxOSAwMDAwMCBuIAowMDAwMDAwNDAzIDAwMDAwIG4gCjAwMDAwMDA0ODcgMDAwMDAgbiAKMDAwMDAwMDU1NyAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDkgL1Jvb3QgMSAwIFIgL0VuY3J5cHQgOCAwIFIgL0lEIFs8NThlMzNlN2I4NjZiNTg4M2Y2ZWNhNDg1MDVjYjkxMGQ+IDw1OGUzM2U3Yjg2NmI1ODgzZjZlY2E0ODUwNWNiOTEwZD5dID4+CnN0YXJ0eHJlZgo3NTUKJSVFT0YK'],
    ['AES-256, packed', 'JVBERi0xLjcKJeLjz9MKNSAwIG9iago8PCAgL0xlbmd0aCA2NCA+PgpzdHJlYW0KRsckrwKxucGxSCE/XPmnDEWtNhKd1tmqt2x7VwG0zN/61Vy8aHXFpKnlH+iqfKzmXY/bIB4xvxL0YvB8KduaZAplbmRzdHJlYW0KZW5kb2JqCjYgMCBvYmoKPDwgIC9MZW5ndGggNjQgPj4Kc3RyZWFtCjTzGiaZo549ZZBCUPxJZC+R576thDoSABDvaMiPxA67DWO1jnNjD7IyQG7Bl97TXbvMJtGn0dH30p7NYmggM/wKZW5kc3RyZWFtCmVuZG9iago4IDAgb2JqCjw8IC9UeXBlIC9PYmpTdG0gL04gNSAvRmlyc3QgMjcgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCAyMDggPj4Kc3RyZWFtCuLK/xvQiJSl+ptvJuiWLHTSespwybYFfFKf9SOWfVDkmT9xDjmuIZYip8jg+i3PiKydyqiQroS8zKIB/ceWo/I/Vvd9/eXOpWcnZHcuDMcCrY1aD3RY04b6l+2/AYS+hWw8wRIdij4wDGuMvJ/N15TUeNvqyglsZIfZhFhsMTV7h8oOwXRR7FGDgrGdIeJS0rbbrAC0rev1zWkhbhe7YZFQi5LZYSYPJlrUUegf0c46BOnECes2ytYQnP939CR+TBKwiAq3wQLnUtxUfrQb300KZW5kc3RyZWFtCmVuZG9iago5IDAgb2JqCjw8IC9GaWx0ZXIgL1N0YW5kYXJkIC9WIDUgL1IgNiAvTGVuZ3RoIDI1NiAvQ0YgPDwgL1N0ZENGIDw8IC9DRk0gL0FFU1YzIC9BdXRoRXZlbnQgL0RvY09wZW4gL0xlbmd0aCAzMiA+PiA+PiAvU3RtRiAvU3RkQ0YgL1N0ckYgL1N0ZENGIC9VIDxmN2QxNmRmZGY1OWRjNWJjNGFiMzJjN2I1Nzg1NjZiZTE0OWJmZGI1NDJhZjc4YzdjZWNhMDAyODIzYTlmNmNlOWZiNTAyOWJkYjI3MDcwYWUzYzBiZWZlNGEwZjg1NDg+IC9VRSA8ZDRiOGU0ZGI5ZGIzODRlZWNjMWEwNjEzYTY1YTE1YWU2MDU0ODVjNjcyYjc2YTJiNzZiYjY5OGY0MmZkZmY3Mj4gL08gPGIzYzAwNjExOTk4MTYxNWI3MzJiODdhNjBkZTdiYjA5MDhiOTc5YWE4M2I2YWRjNmU1YWE2NDk4MzFmMzg1ZmNhN2QyODI5MDJkNDJhN2ZmZTAzNThmMTZmOGI5ZDZiMD4gL09FIDw2NjliZjE0YmQ0ZWMwNDczOWE4Yjk2YTc0Y2NkOGFmMmRiMWZlMWZjOGY0NWI1NzU1ZDBjOGI2Zjg1OTM0MjIwPiAvUGVybXMgPGFiYjZjZDE4MDIxNjZhNTlkYzE1OWQ3ZWI4NjY0MWJiPiAvUCAtMTA4NCA+PgplbmRvYmoKMTAgMCBvYmoKPDwgL1R5cGUgL1hSZWYgL1NpemUgMTEgL1cgWzEgNCAyXSAvRmlsdGVyIC9GbGF0ZURlY29kZSAvUm9vdCAxIDAgUiAvRW5jcnlwdCA5IDAgUiAvSUQgWzw3Mzc2MDM5YTI5YTA3NGEyNDE0Yzc2NDVhY2RjMDI4MD4gPDczNzYwMzlhMjlhMDc0YTI0MTRjNzY0NWFjZGMwMjgwPl0gL0xlbmd0aCA0OSA+PgpzdHJlYW0KeJxjYAADJgYGBg4YxQihmCAUMyMDAwM/AwOIaoIpYQHxvoIFmbTAFEsAAwMAMPUCSAplbmRzdHJlYW0KZW5kb2JqCnN0YXJ0eHJlZgoxMTA0CiUlRU9GCg=='],
  ];
  const real = { fetch: globalThis.fetch, url: URL.createObjectURL };
  beforeEach(() => { // there is no site here to load the reader from: the worker imported above is used
    globalThis.fetch = async () => new Response(new Uint8Array(1));
    URL.createObjectURL = () => 'blob:reader';
  });
  afterEach(() => { globalThis.fetch = real.fetch; URL.createObjectURL = real.url; });

  const file = (base64: string) => new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'x.pdf');
  /** What is written on the only page of a PDF. */
  const words = async (pdf: Uint8Array) => {
    const task = getDocument({ data: pdf.slice() }), doc = await task.promise;
    expect(doc.numPages).toBe(1);
    const { items } = await (await doc.getPage(1)).getTextContent();
    await task.destroy();
    return items.map((i) => ('str' in i ? i.str : '')).join('');
  };
  it.each(LOCKED)('each page still shows what is on it: %s', async (_, base64) => {
    const rows = [1, 2].map((page) => row({ page, newName: `renamed/${page}.pdf` }));
    const zip = unzipSync(new Uint8Array(await (await toZip(rows, new Map([['x.pdf', file(base64)]]))).arrayBuffer()));
    expect([await words(zip['renamed/1.pdf']), await words(zip['renamed/2.pdf'])]).toEqual(['Stamp 1', 'Stamp 2']);
  });
  it('names the page and its file when it cannot be saved', async () => {
    const locked = file(LOCKED[0][1]), task = getDocument({ data: await locked.arrayBuffer() });
    const reader = Object.getPrototypeOf(await task.promise), saves = reader.extractPages;
    reader.extractPages = async () => { throw new Error('Math.sumPrecise is not a function'); }; // what an older browser says
    try {
      await expect(toZip([row({ page: 2, pages: 2, newName: 'renamed/2.pdf' })], new Map([['x.pdf', locked]]))).rejects.toThrow('Page 2 of x.pdf could not be saved as a PDF of its own.');
    } finally {
      reader.extractPages = saves;
      await task.destroy();
    }
  });
});

describe('columns (the stamp list layout)', () => {
  const kerala = row({ number: '202425000001069435', fields: { 'e-Stamp Serial Number': '202425000001069435', 'First Party Name': 'PRINCIPAL',
    'Second Party Name': 'COPIOUS', 'Amount of Stamp Paper Purchased in Numeral': '100', first_party: 'PRINCIPAL', second_party: 'COPIOUS',
    stamp_duty: '100', 'Govt. Reference No.(GRN)': 'KL0346', 'Verification Code': '564654199V' } });
  const shcil = row({ number: 'IN-DL75129378853559Q', fields: { certificate_no: 'IN-DL75129378853559Q', consideration_price: '0\n(Zero)', issued: '12-Jan-2018', account_reference: 'IMPACC' } });
  const cols = columns([kerala, shcil]), heads = cols.map((c) => c.header), cell = (r: typeof kerala, h: string) => cols.find((c) => c.header === h)!.value(r);

  it('shows the common details once, in plain words, whichever stamp system they came from', () => {
    expect(heads).toEqual(expect.arrayContaining(['Issued', 'Stamp duty', 'First party', 'Second party', 'GRN']));
    expect(cell(kerala, 'First party')).toBe('PRINCIPAL');
    expect(cell(kerala, 'GRN')).toBe('KL0346');
    expect(heads).not.toEqual(expect.arrayContaining(['First Party Name', 'first_party', 'stamp_duty', 'certificate_no', 'e-Stamp Serial Number']));
  });
  it('keeps every other detail in one "Other details" column, readable and one line', () => {
    expect(heads.at(-1)).toBe('Other details');
    expect(cell(shcil, 'Other details')).toBe('Account reference: IMPACC; Consideration price: 0 (Zero)');
    expect(cell(kerala, 'Other details')).toBe('Verification Code: 564654199V');
  });
});
