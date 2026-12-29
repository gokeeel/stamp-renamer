import { artworkEnd, findSerial, inkLeft, redInk } from './serial';

/** A white 100 x 100 page with one block of colour in the given rows. */
const page = (rgb: number[], from: number, to: number) => {
  const data = new Uint8ClampedArray(100 * 100 * 4).fill(255);
  for (let i = from * 400; i < to * 400; i += 4) data.set(rgb, i);
  return { data, width: 100, height: 100 };
};

describe('printed serial number', () => {
  const line = (text: string) => ({ words: text.split(' ').map((t) => ({ text: t, bbox: { x0: 0, y0: 0, x1: 1, y1: 1 } })) });
  const read = (text: string, cut = false) => findSerial(text.split('\n').map(line), () => cut);
  it('finds every printed form', () => {
    expect(read('NON-JUDICIAL\nSl. No. B 460101')).toBe('B460101');
    expect(read('BB522753')).toBe('BB522753');
    expect([read('ODISHA 85AA 084001'), read('85 AA 084001')]).toEqual(['85AA084001', '85AA084001']);
    expect(read('INDIA NON JUDICIAL\n814601')).toBe('814601');
  });
  it('gives nothing for other numbers, or for two different serials', () => {
    for (const t of ['', 'Sl. No. 460101', '100100', '0000100', 'B 46010', 'B 4601012', 'ABC 460101', '5AA 084001', 'IN-KA15673950072278V', 'B 460101\nB 460102', '814601\n814602']) expect(read(t)).toBe('');
    expect(read('B 460101\nB460101\n814601')).toBe('B460101');
  });
  it('gives nothing when part of the number was left unread', () => {
    expect([read('522753', true), read('AA 084001', true)]).toEqual(['', '']);
    const img = { data: new Uint8ClampedArray(100 * 20 * 4).fill(255), width: 100 }, box = { x0: 50, y0: 5, x1: 90, y1: 15 };
    expect(inkLeft(img, box)).toBe(false);
    for (let y = 5; y < 15; y++) img.data[(y * 100 + 40) * 4] = 0; // one upright stroke of a letter
    expect(inkLeft(img, box)).toBe(true);
  });
  it('keeps red ink as black and drops black, blue and purple ink', () => {
    const red = redInk(page([200, 20, 20], 30, 50), 0, 1, 70)!;
    expect([red.data[30 * 400], red.data[0]]).toEqual([0, 255]);
    for (const ink of [[20, 20, 20], [40, 40, 160], [150, 90, 170]]) expect(redInk(page(ink, 30, 50), 0, 1, 70)).toBeNull();
  });
  it('finds where artwork of any colour ends', () => {
    const paper = (rgb: number[], to: number) => {
      const img = { data: new Uint8ClampedArray(100 * 400 * 4).fill(255), width: 100, height: 400 };
      for (let i = 0; i < to * 100; i++) img.data.set(rgb, i * 4);
      return img;
    };
    for (const rgb of [[200, 20, 90], [20, 160, 160], [40, 60, 200]]) expect(artworkEnd(paper(rgb, 120))! * 400).toBeCloseTo(120, -2);
    expect(artworkEnd(paper([0, 0, 0], 120))).toBeNull(); // black print is not artwork
    expect(artworkEnd(paper([250, 180, 200], 400))).toBeNull(); // tinted paper
  });
  it('looks only at the asked part of the page', () => {
    expect(redInk(page([200, 20, 20], 30, 50), 0.6, 1, 70)).toBeNull();
    expect(redInk(page([200, 20, 20], 30, 50), 0.3, 0.5, 70)).toMatchObject({ width: 100, height: 20 });
  });
});
