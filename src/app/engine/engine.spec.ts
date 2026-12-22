import { darkestChannel, otsuThreshold, rgba, upscale, qrAreas, qrCorners } from './image';
import { confirmNumber, editNumber, finalise, StampRow } from './batch';

describe('image clean-up', () => {
  it('upscale x2 matches OpenCV INTER_CUBIC (what the Python version used)', () => {
    const g = new Uint8ClampedArray([10, 200, 30, 90, 250, 0, 128, 64, 5, 77, 180, 220]);
    const cv = [[0, 45, 189, 198, 66, 15, 69, 100], [65, 94, 145, 136, 73, 46, 69, 82], [241, 177, 72, 34, 84, 96, 66, 48],
      [243, 164, 31, 10, 113, 154, 114, 91], [71, 61, 44, 77, 143, 187, 185, 185], [0, 0, 51, 117, 161, 208, 228, 242]].flat();
    const out = upscale(g, 4, 3, 2);
    expect(out.length).toBe(cv.length);
    out.forEach((v, i) => expect(Math.abs(v - cv[i])).toBeLessThanOrEqual(1));
  });
  it('upscale x2.5 matches OpenCV INTER_CUBIC too (10 x 8 output)', () => {
    const g = new Uint8ClampedArray([10, 200, 30, 90, 250, 0, 128, 64, 5, 77, 180, 220]);
    const cv = [0, 4, 122, 215, 188, 79, 13, 37, 85, 101, 15, 45, 121, 179, 157, 80, 33, 49, 82, 92, 160, 148, 125, 99, 81, 78, 72, 67, 63, 61,
      255, 225, 119, 24, 18, 83, 118, 97, 62, 50, 231, 190, 89, 7, 22, 106, 159, 143, 110, 99, 89, 81, 54, 42, 76, 133, 178, 184, 176, 176,
      0, 0, 26, 68, 118, 154, 193, 216, 226, 235, 0, 0, 24, 70, 121, 156, 195, 219, 231, 240];
    const out = upscale(g, 4, 3, 2.5);
    expect(out.length).toBe(cv.length);
    out.forEach((v, i) => expect(Math.abs(v - cv[i])).toBeLessThanOrEqual(1));
  });
  it('darkestChannel makes pink ink darker than plain grey does', () => {
    const pink = { width: 1, height: 1, data: new Uint8ClampedArray([240, 150, 180, 255]) } as ImageData;
    expect(darkestChannel(pink)[0]).toBe(150); // plain grey would be 180: too close to white paper
  });
  it('otsuThreshold splits a two-tone image between the tones', () => {
    const g = new Uint8ClampedArray(100).map((_, i) => (i < 50 ? 20 : 220));
    const t = otsuThreshold(g);
    expect(t).toBeGreaterThanOrEqual(20);
    expect(t).toBeLessThan(220);
  });
  it('rgba keeps grey levels, or with a threshold leaves only black and white', () => {
    const g = new Uint8ClampedArray([0, 100, 200, 255]);
    expect([...rgba(g, 2, 2).data.filter((_, i) => i % 4 === 0)]).toEqual([0, 100, 200, 255]);
    expect([...rgba(g, 2, 2, 150).data.filter((_, i) => i % 4 === 0)]).toEqual([0, 0, 255, 255]);
  });
  it('a uniform image does not throw and stays one colour', () => {
    const img = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(128) } as ImageData;
    const out = rgba(new Uint8ClampedArray(4).fill(128), 2, 2, otsuThreshold(new Uint8ClampedArray(4).fill(128)));
    expect(new Set(out.data).size).toBeLessThanOrEqual(2); // grey values all equal, alpha 255
  });
});

const row = (p: Partial<StampRow>): StampRow => ({
  id: 0, file: 'a.pdf', path: 'a.pdf', page: 1, pages: 1, number: '', numberType: '', system: '', state: '',
  readFrom: '', status: 'Renamed', note: '', newName: '', fields: {}, ...p,
});

describe('finalise', () => {
  it('the same number on two pages -> both Duplicate, neither renamed', () => {
    const out = finalise([row({ number: 'R0B2026L608', file: '26.pdf' }), row({ number: 'R0B2026L608', file: '27.pdf' })]);
    expect(out.map((r) => r.status)).toEqual(['Duplicate', 'Duplicate']);
    expect(out.map((r) => r.newName)).toEqual(['check/26_p1.pdf', 'check/27_p1.pdf']);
  });
  it('a unique number -> renamed/<number>.pdf; a Check page stays in check/ until a person confirms it', () => {
    const out = finalise([row({ number: 'BR000000000000000000001' }), row({ number: 'IN-GJ70842021960439V', status: 'Check' })]);
    expect(out.map((r) => [r.status, r.newName])).toEqual([
      ['Renamed', 'renamed/BR000000000000000000001.pdf'], ['Check', 'check/a_p1.pdf']]);
    expect(finalise([confirmNumber(out[1])])[0].newName).toBe('renamed/IN-GJ70842021960439V.pdf');
  });
  it('No stamp found -> check/<file>_p<N>.pdf; Error -> no file', () => {
    const out = finalise([row({ status: 'No stamp found', file: 'scan 3.pdf', page: 7 }), row({ status: 'Error', file: 'x.txt' })]);
    expect(out.map((r) => r.newName)).toEqual(['check/scan 3_p7.pdf', '']);
  });
  it('a Check row with two numbers on one page is never renamed', () => {
    const [r] = finalise([row({ number: '', status: 'Check', note: 'two stamp numbers on one page' })]);
    expect(r.newName).toBe('check/a_p1.pdf');
  });
});

describe('editNumber (a person corrects a number in Sheet view)', () => {
  it('typing a number on an unread page renames it and marks it Edited', () => {
    const [r] = finalise([editNumber(row({ status: 'No stamp found', file: 's.pdf' }), ' IN-KA15673950072278V ')]);
    expect([r.number, r.status, r.readFrom, r.newName]).toEqual(['IN-KA15673950072278V', 'Renamed', 'Edited', 'renamed/IN-KA15673950072278V.pdf']);
    expect(r.note).toContain('Edited by hand');
  });
  it('clearing the number sends the page back to check/', () => {
    const [r] = finalise([editNumber(row({ number: 'IN-KA15673950072278V' }), '')]);
    expect([r.status, r.newName]).toEqual(['No stamp found', 'check/a_p1.pdf']);
  });
  it('fixing one of a duplicate pair releases the other', () => {
    const dup = finalise([row({ id: 1, number: 'R0B2026L608', file: '26.pdf' }), row({ id: 2, number: 'R0B2026L608', file: '27.pdf' })]);
    const out = finalise([dup[0], editNumber(dup[1], 'R0B2026L598')]);
    expect(out.map((r) => r.status)).toEqual(['Renamed', 'Renamed']);
  });
  it('keeps only capital letters, digits and hyphens: lower case is raised, spaces and stray marks dropped', () => {
    expect(editNumber(row({}), ' in-ka 1567395007/2278v. ').number).toBe('IN-KA15673950072278V');
  });
  it.each([
    ['IN-PB00000000000001Y', '', true], ['IN-PB0000000000001Y', '', false], ['INPB00000000000001Y', '', false], ['PB00000000000001Y', '', false],
    ['BR000000000000000000001', '', true], ['BR00000000000000000001', '', false], ['202425000000000001', '', true], ['0000AB00000000000001', '', true],
    ['R0A2026A0001', '', true], ['12345670000000000001-00000042', '', true], ['1234567000000000001-00000042', 'e-Franking', false],
    ['A000001', '', true], ['00AA000001', '', true], ['000001', '', true], ['12345', '', false],
  ])('typed %s on a page of "%s": accepted = %s', (number, system, ok) => {
    expect(editNumber(row({ system }), number).status).toBe(ok ? 'Renamed' : 'Check');
  });
  it('a Jharkhand receipt number keeps its lower case, so a typed one still matches a read one', () => {
    expect(editNumber(row({}), '0000Ab00000000000001').number).toBe('0000ab00000000000001');
  });
  it('an Error row for a whole file that would not open (page 0) cannot be given a number', () => {
    const r = row({ status: 'Error', page: 0, note: 'Password-protected PDF' });
    expect(editNumber(r, 'IN-KA15673950072278V')).toBe(r);
  });
  it('an Error page whose reading crashed can be given a number in review: a person read it off the page', () => {
    const r = row({ status: 'Error', page: 3, note: 'Page could not be read: x' });
    expect(editNumber(r, 'IN-KA15673950072278V')).toMatchObject({ status: 'Renamed', number: 'IN-KA15673950072278V', readFrom: 'Edited' });
  });
});

describe('confirmNumber (a person checked the page in review and the number is right)', () => {
  const r = { id: 1, file: 'a.pdf', path: 'a.pdf', page: 1, pages: 1, number: 'IN-KA15673950072278V', numberType: 'Certificate No.', system: '', state: 'KA',
    readFrom: 'OCR text', status: 'Check', note: 'Read from OCR text', newName: '', fields: {} } as StampRow;
  it('turns a Check page into Renamed, keeping where the number was read from', () => {
    expect(confirmNumber(r)).toMatchObject({ status: 'Renamed', note: 'Checked by hand', readFrom: 'OCR text', number: 'IN-KA15673950072278V' });
  });
  it('leaves pages with no number, and other statuses, as they are', () => {
    expect(confirmNumber({ ...r, number: '', status: 'No stamp found' })).toMatchObject({ status: 'No stamp found' });
    expect(confirmNumber({ ...r, status: 'Error' })).toMatchObject({ status: 'Error' });
  });
});

describe('qrCorners (is there anything QR-like on the page?)', () => {
  const W = 400, H = 300;
  const page = () => new Uint8ClampedArray(W * H).fill(255);
  const box = (g: Uint8ClampedArray, x: number, y: number, size: number, v: number) => {
    for (let j = y; j < y + size; j++) for (let i = x; i < x + size; i++) g[j * W + i] = v;
  };
  // A QR corner square: 7x7 modules dark, 5x5 light, 3x3 dark. Module = 4 px here (a small, low-resolution QR).
  const finder = (g: Uint8ClampedArray, x: number, y: number, m = 4) => { box(g, x, y, 7 * m, 0); box(g, x + m, y + m, 5 * m, 255); box(g, x + 2 * m, y + 2 * m, 3 * m, 0); };

  it('counts the three corner squares of a QR', () => {
    const g = page();
    finder(g, 40, 40); finder(g, 200, 40); finder(g, 40, 200);
    expect(qrCorners(g, W, H)).toBe(3);
  });

  it('does not count a lone corner-square shape (a letter or ink blot) or mismatched sizes as a QR', () => {
    const one = page();
    finder(one, 40, 40);
    expect(qrCorners(one, W, H)).toBe(1);
    const mixed = page();
    finder(mixed, 40, 40, 2); finder(mixed, 200, 40, 8); finder(mixed, 40, 160, 4);
    expect(qrCorners(mixed, W, H)).toBe(1);
  });

  it('qrAreas: the square the three corners span, with room around it; none for a lone or bent set', () => {
    const g = page();
    finder(g, 40, 40); finder(g, 200, 40); finder(g, 40, 200);
    const [a, ...more] = qrAreas(g, W, H);
    expect(more).toEqual([]);
    expect(a.x0).toBeLessThanOrEqual(40); expect(a.y0).toBeLessThanOrEqual(40);
    expect(a.x1).toBeGreaterThanOrEqual(228); expect(a.y1).toBeGreaterThanOrEqual(228);
    const bent = page();
    finder(bent, 40, 40); finder(bent, 200, 40); finder(bent, 300, 200); // no right angle at any corner
    expect(qrAreas(bent, W, H)).toEqual([]);
  });

  it('finds nothing on a blank page or a ruled table', () => {
    expect(qrCorners(page(), W, H)).toBe(0);
    const g = page();
    for (let y = 20; y < H; y += 25) g.fill(0, y * W, (y + 2) * W);
    for (let x = 30; x < W; x += 60) for (let y = 0; y < H; y++) g[y * W + x] = 0;
    expect(qrCorners(g, W, H)).toBe(0);
  });
});
