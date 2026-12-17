import { otsuThreshold, toBlackWhite } from './image';
import { finalise, StampRow } from './batch';

describe('image clean-up', () => {
  it('otsuThreshold splits a two-tone image between the tones', () => {
    const g = new Uint8ClampedArray(100).map((_, i) => (i < 50 ? 20 : 220));
    const t = otsuThreshold(g);
    expect(t).toBeGreaterThanOrEqual(20);
    expect(t).toBeLessThan(220);
  });
  it('a uniform image does not throw and stays one colour', () => {
    const img = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(128) } as ImageData;
    const out = toBlackWhite(img);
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
  it('a unique number -> renamed/<number>.pdf; Check keeps its name in renamed/', () => {
    const out = finalise([row({ number: 'BR000000000000000000001' }), row({ number: 'IN-GJ70842021960439V', status: 'Check' })]);
    expect(out.map((r) => [r.status, r.newName])).toEqual([
      ['Renamed', 'renamed/BR000000000000000000001.pdf'], ['Check', 'renamed/IN-GJ70842021960439V.pdf']]);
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
