import { fileText, vendorCheck } from './vendor';

describe('vendorCheck (vendor list vs scanned numbers)', () => {
  // Pasted from Excel: tab-separated, a header row, lower case, and one number the scans do not have.
  const pasted = 'Sl\tCertificate No\tAmount\n1\tin-ka97293596314019y\t500\n2\tIN-DL25991952126155R\t100\n3\tIN-AP66297804434015X\t100\n';
  const scanned = ['IN-KA97293596314019Y', 'IN-DL25991952126155R', 'IN-TR34416348432804X', ''];

  it('splits numbers into matched, missing from the scans, and extra (scanned but not listed)', () => {
    expect(vendorCheck(pasted, scanned)).toEqual({
      matched: ['IN-KA97293596314019Y', 'IN-DL25991952126155R'],
      missing: ['IN-AP66297804434015X'],
      extra: ['IN-TR34416348432804X'],
    });
  });

  it('counts a scanned number written anywhere in the text as listed, even one no rule recognises', () => {
    expect(vendorCheck('receipt 1797148125636 ok', ['1797148125636'])).toEqual({ matched: ['1797148125636'], missing: [], extra: [] });
  });
});

describe('fileText (the vendor list as a file)', () => {
  it('reads a CSV as it is', async () => {
    expect(await fileText(new File(['Sl,Certificate No\n1,IN-KA97293596314019Y\n'], 'list.csv'))).toContain('IN-KA97293596314019Y');
  });

  it('reads every cell of every sheet of an Excel file', async () => {
    const { Workbook } = await import('exceljs');
    const wb = new Workbook();
    wb.addWorksheet('Jan').addRows([['Sl', 'Certificate No', 'Amount'], [1, 'IN-KA97293596314019Y', 500]]);
    wb.addWorksheet('Feb').addRow([2, 'IN-DL25991952126155R', 100]);
    const text = await fileText(new File([await wb.xlsx.writeBuffer()], 'list.xlsx'));
    expect(vendorCheck(text, []).missing).toEqual(['IN-KA97293596314019Y', 'IN-DL25991952126155R']);
  }, 20_000); // loading exceljs cold takes a few seconds

  it('refuses a file type it cannot read', async () => {
    await expect(fileText(new File(['x'], 'scan.jpg'))).rejects.toThrow('PDF, Excel (.xlsx), CSV or text');
  });
});
