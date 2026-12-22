import { unwrapShcil } from './shcil-envelope';
import { plainDate } from './date';
import { findMatches } from './match';
import { javaMap, shcilQr } from './test-fixtures';

describe('unwrapShcil', () => {
  it('reads CODE:value lines (doc.securecode.data)', async () => {
    const qr = await shcilQr('19:doc.securecode.data', 'CERTID:IN-KA00000000000000X\n03:IN-KA00000000000000X\n28:500\n');
    const f = await unwrapShcil(qr);
    expect(f['certificate_no']).toBe('IN-KA00000000000000X');
    expect(f['stamp_duty']).toBe('500');
  });

  it('keeps CERTID over 103 and stores the base certificate (a rectified Punjab stamp)', async () => {
    const qr = await shcilQr('8:ods.data', 'CERTID:IN-PB00000000000002S\n27:IN-PB00000000000001S\n103:IN-PB00000000000002S\n28:5\n');
    const f = await unwrapShcil(qr);
    expect(f['certificate_no']).toBe('IN-PB00000000000002S');
    expect(f['base_certificate_no']).toBe('IN-PB00000000000001S');
  });

  it('reads code 128 as the duty (Punjab since 2026), but keeps it apart if 28 is there too', async () => {
    const only = await unwrapShcil(await shcilQr('19:doc.securecode.data', 'CERTID:IN-PB00000000000000Y\n128:500\n'));
    const both = await unwrapShcil(await shcilQr('19:doc.securecode.data', 'CERTID:IN-PB00000000000000Y\n128:510\n28:500\n'));
    expect(only['stamp_duty']).toBe('500');
    expect([both['stamp_duty'], both['code_128']]).toEqual(['500', '510']);
  });

  it('reads the 2018 Java map variant', async () => {
    const qr = await shcilQr('8:ods.data', javaMap([
      ['Purchased by', 'Y BANK'], ['CERTID', 'IN-DL00000000000000Q'], ['Stamp Duty Amount(Rs.)', '100\n (One Hundred only)'],
      ['Certificate No.', 'IN-DL00000000000000Q'], ['Consideration Price (Rs.)', null], ['First Party', 'Y BANK'],
    ]));
    const f = await unwrapShcil(qr);
    expect(f['certificate_no']).toBe('IN-DL00000000000000Q');
    expect(f['first_party']).toBe('Y BANK');
    expect(f['consideration_price']).toBe('');
  });

  it('throws on a malformed QR', async () => {
    await expect(unwrapShcil('ES01BG!!notbase64')).rejects.toThrow();
    await expect(unwrapShcil('HTTPS://example.com')).rejects.toThrow();
  });
});

describe('findMatches', () => {
  it('SHCIL from unwrapped fields: number, state, duty with commas stripped', async () => {
    const f = await unwrapShcil(await shcilQr('8:ods.data', 'CERTID:IN-AS00000000000000S\n28:1,30,00,000\n11:A\n'));
    const [m] = findMatches([{ text: '', fields: f, from: 'QR' }]);
    expect([m.system, m.number, m.numberType, m.state, m.fields['stamp_duty'], m.from])
      .toEqual(['SHCIL e-Stamp', 'IN-AS00000000000000S', 'Certificate No.', 'AS', '13000000', 'QR']);
  });

  it('SHCIL from a digital text layer', () => {
    const [m] = findMatches([{ text: 'e-Stamp Certificate No. : IN-KA12345678901234Y Issue Date', from: 'Text' }]);
    expect([m.number, m.state]).toEqual(['IN-KA12345678901234Y', 'KA']);
  });

  it('Kerala Treasury serial and amount', () => {
    const qr = 'e-Stamp Serial Number: 202425000000000001\nVerification Code: 1V\nAmount of Stamp Paper Purchased in Numeral:100\nFirst Party Name: A';
    const [m] = findMatches([{ text: qr, from: 'QR' }]);
    expect([m.system, m.number, m.state, m.fields['stamp_duty']]).toEqual(['Kerala Treasury', '202425000000000001', 'KL', '100']);
  });

  it('Bihar pipe-separated QR', () => {
    const [m] = findMatches([{ text: 'BR000000000000000000001|100|100|0|0|0|SOME BANK|', from: 'QR' }]);
    expect([m.system, m.number, m.state, m.fields['stamp_duty'], m.fields['first_party']])
      .toEqual(['Bihar', 'BR000000000000000000001', 'BR', '100', 'SOME BANK']);
  });

  it('Jharkhand receipt from text and from QR, typed Receipt No.', () => {
    const t = findMatches([{ text: 'Receipt Number : 00109f1effc73b7cb41b GRN Number : 2600000000', from: 'Text' }]);
    const q = findMatches([{ text: '00109f1effc73b7cb41b-Date:08/Dec/2026 12:01:10 pm-Amount:120-SOME BANK-Agreement-Bokaro', from: 'QR' }]);
    expect([t[0].number, t[0].numberType, t[0].state, t[0].fields['grn']]).toEqual(['00109f1effc73b7cb41b', 'Receipt No.', 'JH', '2600000000']);
    expect([q[0].number, q[0].fields['stamp_duty'], q[0].fields['first_party']]).toEqual(['00109f1effc73b7cb41b', '120', 'SOME BANK']);
  });

  const jh = (first: string) => `Receipt Number :   00109f1effc73b7cb41b \nReceipt Date :   08-Dec-2026 12:01:10 pm \nReceipt Amount :   1,200/- \nAmount In Words :   X Only \nDocument Type :   Agreement or Memorandum of an\nAgreement \nDistrict Name :   Bokaro \nStamp Duty Paid By :   PAYER LTD \nPurpose of stamp duty paid :   AGREEMENT \nFirst Party Name :   ${first}\nSecond Party Name :   AS PER AGREEMENT WITH SOME\nBANK \nGRN Number :   2600000000\n-: This stamp paper`;
  it('Jharkhand receipt: each detail from its own label, wrapped lines joined, commas in the amount', () => {
    const [m] = findMatches([{ text: jh('FIRST LTD '), from: 'Text' }]);
    expect(m.fields).toEqual({ issued: '08-Dec-2026 12:01:10 PM', stamp_duty: '1200', first_party: 'FIRST LTD', second_party: 'AS PER AGREEMENT WITH SOME BANK',
      duty_paid_by: 'PAYER LTD', document_type: 'Agreement or Memorandum of an Agreement', purpose: 'AGREEMENT', district: 'Bokaro', grn: '2600000000' });
  });
  it('Jharkhand receipt: an empty first party stays empty, it never takes the next label', () => {
    expect(findMatches([{ text: jh(''), from: 'Text' }])[0].fields['first_party']).toBe('');
  });

  const hr = (block: string) => `Name: \nBuyer / Second Party Detail \nPhone:\nState :\n${block}\nName :\nState :\nNa Na Na\n98******70\nNa Na \nSeller / First Party Detail \nPurpose :   Agreement \nCertificate No.   R0B2026L621\nGRN No.   162964987\nDate :   02/12/2026 \nStamp Duty Paid :   ₹ 1,300 \n`;
  it('Haryana soft copy: both parties, purpose, day-first date and commas in the amount', () => {
    const [m] = findMatches([{ text: hr('SELLER LTD\nAs per agreement\nNa Na\nNa Na Na\n98******70'), from: 'Text' }]);
    expect(m.fields).toEqual({ grn: '162964987', issued: '02-Dec-2026', stamp_duty: '1300', first_party: 'SELLER LTD', second_party: 'As per agreement', purpose: 'Agreement' });
  });
  it('Haryana soft copy: a wrapped name changes the shape, so no party is guessed', () => {
    const [m] = findMatches([{ text: hr('SELLER WITH A LONG\nNAME LTD\nAs per agreement\nNa Na\nNa Na Na\n98******70'), from: 'Text' }]);
    expect(m.number).toBe('R0B2026L621');
    expect(m.fields['first_party']).toBeUndefined();
  });

  it('a barcode and a QR of the same certificate count as read from the QR', async () => {
    const f = await unwrapShcil(await shcilQr('19:doc.securecode.data', 'CERTID:IN-UP00000000000000Y\n28:100\n'));
    const [m] = findMatches([{ text: 'IN-UP00000000000000Y', from: 'Code 128' }, { text: '', fields: f, from: 'QR' }]);
    expect([m.from, m.fields['stamp_duty']]).toEqual(['QR', '100']);
  });

  it('Haryana e-GRAS only when the page mentions GRN; GRN never becomes the number', () => {
    const [m] = findMatches([{ text: 'Certificate No. R0B2026L621 GRN No. 162964987 Stamp Duty Paid : 300', from: 'Text' }]);
    expect([m.system, m.number, m.state, m.fields['grn']]).toEqual(['Haryana e-GRAS', 'R0B2026L621', 'HR', '162964987']);
    expect(findMatches([{ text: 'Certificate No. R0B2026L621', from: 'Text' }])).toEqual([]);
  });

  it('Haryana Code 39: letters required, digits-only GRN ignored', () => {
    expect(findMatches([{ text: 'R0B2026L621', from: 'Code 39' }])[0].number).toBe('R0B2026L621');
    expect(findMatches([{ text: '162964987', from: 'Code 39' }])).toEqual([]);
  });

  it('Code 128 SHCIL certificate fallback', () => {
    const [m] = findMatches([{ text: 'IN-GJ70842021960439V', from: 'Code 128' }]);
    expect([m.number, m.state]).toEqual(['IN-GJ70842021960439V', 'GJ']);
  });

  it('two different numbers -> two matches; the same number twice -> one', () => {
    const two = findMatches([{ text: 'IN-KA00000000000001X and IN-KA00000000000002X', from: 'Text' }]);
    const one = findMatches([{ text: 'IN-KA00000000000001X', from: 'Text' }, { text: 'IN-KA00000000000001X', from: 'Code 128' }]);
    expect(two.length).toBe(2);
    expect(one.length).toBe(1);
  });

  it('a link-only QR (Haryana, MP SAMPADA) matches nothing', () => {
    expect(findMatches([{ text: 'http://egrashry.nic.in/webpages/reports/stamp_rpt.aspx?x=1', from: 'QR' }])).toEqual([]);
  });

  it('code 06 is the purchaser, not a raw code', async () => {
    const f = await unwrapShcil(await shcilQr('19:doc.securecode.data', 'CERTID:IN-AN00000000000000Y\n06:SOME BUYER\n28:100\n'));
    expect(f['purchased_by']).toBe('SOME BUYER');
    expect(f['code_06']).toBeUndefined();
  });

  it('OCR text with stray spaces inside a certificate number still matches', () => {
    const [m] = findMatches([{ text: 'Certificate No. : IN-TN00000000 1 00000Y\nIssued', from: 'OCR text' }]);
    expect(m.number).toBe('IN-TN00000000100000Y');
    expect(findMatches([{ text: 'IN-TN00000000 1 00000Y', from: 'Text' }])).toEqual([]); // a real text layer is not "repaired"
  });

  it('e-franking Data Matrix (Telangana, also on Bihar stamp paper): number = machine + 13 digits + counter; no state', () => {
    const [m] = findMatches([{ text: 'JAN02261015000000500P1P1234567000000000000100000042      Agreement\u0001\u00ff', from: 'Data Matrix' }]);
    expect([m.system, m.number, m.numberType, m.state]).toEqual(['e-Franking', '12345670000000000001-00000042', 'e-Franking No.', '']);
    expect([m.fields['issued'], m.fields['stamp_duty'], m.fields['franking_machine']]).toEqual(['02-Jan-2026 10:15:00 AM', '500', '1234567']);
    expect(findMatches([{ text: 'JAN02261015000000500P1P1234567000000000000100000042', from: 'QR' }])).toEqual([]);
  });
});

describe('plainDate (one date format in the stamp list)', () => {
  it.each([
    ['02/12/2026', '02-Dec-2026'], ['25-Nov-2026 09:32 PM', '25-Nov-2026 09:32 PM'], ['08-Dec-2026 12:01:10 pm', '08-Dec-2026 12:01:10 PM'],
    ['08/Dec/2026 8:05 am', '08-Dec-2026 08:05 AM'], ['13-Dec-2026 07:48:45', '13-Dec-2026 07:48:45 AM'], ['13-Dec-2026 00:10:00', '13-Dec-2026 12:10:00 AM'],
    ['13-Dec-2026 19:48:45', '13-Dec-2026 07:48:45 PM'], ['12/25/2026', '12/25/2026'], ['soon', 'soon'],
  ])('%s -> %s', (printed, shown) => expect(plainDate(printed)).toBe(shown));
});
