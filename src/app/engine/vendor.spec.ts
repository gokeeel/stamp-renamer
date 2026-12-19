import { vendorCheck } from './vendor';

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
