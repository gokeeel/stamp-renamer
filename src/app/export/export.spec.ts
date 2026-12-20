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
