import { whyCounts, WHY } from './batch';
import { Batch, filesLeft, planResume, savedLanes, saveLanes, signatureOf, summarise, timeTaken } from './resume';
import { StampRow } from './batch';
import { canResume, causeOf, errorGroups, ReaderStopped } from './errors';
import { seenBefore } from './history.service';

const row = (id: number, path: string, page: number, pages: number, more: Partial<StampRow> = {}): StampRow => ({
  id, file: path.split('/').pop()!, path, page, pages, number: page ? `IN-KA0000000000000${id % 10}A` : '', numberType: '', system: '', state: '',
  readFrom: '', status: page ? 'Renamed' : 'Error', note: '', newName: '', fields: {}, ...more,
});
const input = (path: string, size: number) => ({ path, file: new File([new Uint8Array(size)], path.split('/').pop()!) });
const batch = (rows: StampRow[], more: Partial<Batch> = {}): Batch => ({
  id: 'x', name: 'F', at: 1, updatedAt: 1, signature: '', runAgain: false, removed: [], rows,
  files: [{ path: 'F/a.pdf', size: 10 }, { path: 'F/b.pdf', size: 20 }, { path: 'F/c.pdf', size: 30 }], ...more,
});
const all = [input('F/a.pdf', 10), input('F/b.pdf', 20), input('F/c.pdf', 30)];

describe('filesLeft', () => {
  it('a file is done with every page read, or with its own error row; else it is left', () => {
    expect([...filesLeft(batch([row(100001, 'F/a.pdf', 1, 2), row(200000, 'F/b.pdf', 0, 0)]))]).toEqual(['F/a.pdf', 'F/c.pdf']);
    expect(summarise(batch([row(100001, 'F/a.pdf', 1, 1), row(200001, 'F/b.pdf', 1, 1), row(300001, 'F/c.pdf', 1, 1)])).filesLeft).toBe(0);
  });

  it('a page a person removed counts as done, so it does not come back', () => {
    const b = batch([row(100001, 'F/a.pdf', 1, 2)], { removed: [{ id: 100002, pages: 2 }, { id: 200001, pages: 1 }, { id: 300000, pages: 0 }] });
    expect(filesLeft(b).size).toBe(0);
  });
});

describe('time taken', () => {
  it('is on the History line, and reads as minutes and seconds', () => {
    expect(timeTaken(summarise(batch([], { took: 474_400 })).took)).toBe('7 min 54 s');
    expect([0, 35_400, 59_600, 3_599_000, 3_900_000].map(timeTaken)).toEqual(['0 s', '35 s', '1 min 0 s', '59 min 59 s', '1 h 5 min']);
  });
  it('is unknown for a batch first read before time was kept', () => expect(timeTaken(summarise(batch([])).took)).toBe('—'));
});

describe('planResume (read only what failed or was never read)', () => {
  const failedPage = { status: 'Error' as const, number: '', cause: 'internet' as const };
  const b = batch([row(100001, 'F/a.pdf', 1, 2), row(100002, 'F/a.pdf', 2, 2, failedPage), row(200000, 'F/b.pdf', 0, 0, { cause: 'locked' })]);

  it('keeps pages already read and errors that would only repeat; drops the failed page', () => {
    const p = planResume(b, all);
    expect(p.kept.map((r) => r.id)).toEqual([100001, 200000]);
    expect([p.work, p.missing, p.extra]).toEqual([true, 0, 0]);
  });

  it('keeps the rows of files not chosen, and counts what is missing and what does not belong', () => {
    const p = planResume(b, [input('F/c.pdf', 30), input('F/new.pdf', 5)]);
    expect(p.kept.map((r) => r.id)).toEqual([100001, 100002, 200000]);
    expect([p.work, p.missing, p.extra]).toEqual([true, 1, 1]);
  });

  it('reads a locked file again once it was replaced, but never replaces pages already read', () => {
    const p = planResume(b, [input('F/a.pdf', 99), input('F/b.pdf', 21)]);
    expect([...p.files.keys()]).toEqual(['F/b.pdf']);
    expect(p.batchFiles[1].size).toBe(21);
    expect(p.kept.map((r) => r.id)).toEqual([100001, 100002]);
  });

  it('finds files by name and size when the folder has moved, unless two could be meant', () => {
    expect([...planResume(b, [input('Other/x/c.pdf', 30)]).files.keys()]).toEqual(['F/c.pdf']);
    expect(planResume(b, [input('p/c.pdf', 30), input('q/c.pdf', 30)]).files.size).toBe(0);
  });

  it('has no work when only errors that would repeat remain', () => {
    const done = batch([row(100001, 'F/a.pdf', 1, 1), row(200000, 'F/b.pdf', 0, 0, { cause: 'locked' }), row(300000, 'F/c.pdf', 0, 0, { cause: 'notpdf' })]);
    expect(planResume(done, all).work).toBe(false);
  });
});

describe('errors by reason', () => {
  it('sorts what the browser and pdf.js throw', () => {
    expect(causeOf(new Error('Setting up fake worker failed: "Failed to fetch dynamically imported module: https://x/pdf.worker.min.mjs".'))).toBe('internet');
    expect(causeOf(Object.assign(new Error('x'), { name: 'PasswordException' }))).toBe('locked');
    expect(causeOf(Object.assign(new Error('x'), { name: 'InvalidPDFException' }))).toBe('damaged');
    expect(causeOf(new DOMException('x', 'NotReadableError'))).toBe('moved');
    expect(causeOf(new ReaderStopped('x'))).toBe('reader');
    expect(causeOf(new Error('anything else'))).toBe('other');
  });

  it('counts the groups, biggest first, and leaves out a page whose number was typed since', () => {
    const rows = [row(1, 'a', 1, 1, { status: 'Error', cause: 'locked' }), row(2, 'a', 1, 1, { status: 'Error', cause: 'internet' }),
      row(3, 'a', 1, 1, { status: 'No stamp found', cause: 'internet' }), row(4, 'a', 1, 1, { cause: 'internet', readFrom: 'Edited' }), row(5, 'a', 1, 1)];
    expect(errorGroups(rows).map((g) => [g.cause, g.count, g.resume])).toEqual([['internet', 2, true], ['locked', 1, false]]);
    expect(rows.map(canResume)).toEqual([false, true, true, false, false]);
  });
});

describe('seenBefore (the same stamp in an earlier batch)', () => {
  const past = new Map([['N1', [{ name: 'BFL-PB', at: Date.UTC(2026, 11, 22, 6), path: 'BFL-PB/a.pdf', size: 10, page: 1 }]]]);
  it('warns for another scan with the same number, not for the same folder read again', () => {
    expect(seenBefore(past, row(1, 'BFL-PB/z.pdf', 1, 1, { number: 'N1' }), 10)).toBe('Already in BFL-PB, 22 Dec');
    expect(seenBefore(past, row(1, 'BFL-PB/a.pdf', 1, 1, { number: 'N1' }), 10)).toBeUndefined();
    expect(seenBefore(past, row(1, 'z.pdf', 1, 1, { number: '' }), 10)).toBeUndefined();
  });

  it('warns for the very same file when it sits in another folder, or was chosen on its own', () => {
    expect(seenBefore(past, row(1, 'Manipur/a.pdf', 1, 1, { number: 'N1' }), 10)).toBe('Already in BFL-PB, 22 Dec');
    expect(seenBefore(past, row(1, 'a.pdf', 1, 1, { number: 'N1' }), 10)).toBe('Already in BFL-PB, 22 Dec');
    const loose = new Map([['N1', [{ name: 'Files', at: Date.UTC(2026, 11, 22, 6), path: 'a.pdf', size: 10, page: 1 }]]]);
    expect(seenBefore(loose, row(1, 'a.pdf', 1, 1, { number: 'N1' }), 10)).toBe('Already in Files, 22 Dec');
  });
});

describe('signatureOf', () => {
  it('is the same for the same files in any order, and differs when one changes', () => {
    const f = [{ path: 'a', size: 1 }, { path: 'b', size: 2 }];
    expect(signatureOf([f[1], f[0]])).toBe(signatureOf(f));
    expect(signatureOf([f[0], { path: 'b', size: 3 }])).not.toBe(signatureOf(f));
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

describe('why no number', () => {
  it('counts only the pages still without one, the commonest reason first', () => {
    const row = (status: string, why?: string) => ({ status, why }) as unknown as StampRow;
    const counts = whyCounts([row('No stamp found', 'no-code'), row('No stamp found', 'link'), row('No stamp found', 'link'), row('Renamed', 'no-code')]);
    expect(counts.map((c) => c.count)).toEqual([2, 1]);
    expect(counts[0].label).toBe(WHY.link);
  });
});
