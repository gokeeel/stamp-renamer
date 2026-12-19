import { carryOver, savedLanes, saveLanes, Saved } from './resume';
import { StampRow } from './batch';

const row = (id: number, path: string, page: number, pages: number): StampRow => ({
  id, file: path, path, page, pages, number: page ? `IN-KA0000000000000${id % 10}A` : '', numberType: '', system: '', state: '',
  readFrom: '', status: page ? 'Renamed' : 'Error', note: '', newName: '', fields: {},
});

describe('carryOver (resume a batch after the tab closed)', () => {
  const saved: Saved = {
    at: 1, sizes: { 'a.pdf': 10, 'b.pdf': 20 },
    rows: [row(100001, 'a.pdf', 1, 3), row(100002, 'a.pdf', 2, 3), row(200000, 'b.pdf', 0, 0)],
  };
  const input = (path: string, size: number) => ({ path, file: new File([new Uint8Array(size)], path) });

  it('keeps rows of unchanged files, renumbered for the new file order', () => {
    const kept = carryOver(saved, [input('new.pdf', 5), input('a.pdf', 10), input('b.pdf', 21)]);
    expect(kept.map((r) => [r.path, r.page, r.id])).toEqual([['a.pdf', 1, 200001], ['a.pdf', 2, 200002]]);
  });

  it('keeps nothing for a different folder, or when nothing was saved', () => {
    expect(carryOver(saved, [input('x.pdf', 10)])).toEqual([]);
    expect(carryOver(null, [input('a.pdf', 10)])).toEqual([]);
  });
});

describe('savedLanes (how many pages at once the person chose)', () => {
  beforeEach(() => localStorage.clear());

  it('uses the default until a choice is saved, then the choice', () => {
    expect(savedLanes(2)).toBe(2);
    saveLanes(4);
    expect(savedLanes(2)).toBe(4);
  });

  it('ignores a stored value that is not one of the offered choices', () => {
    localStorage.setItem('stamp-renamer.lanes', '99');
    expect(savedLanes(2)).toBe(2);
  });
});
