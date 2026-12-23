import { rollTo } from './roll';

const still = () => { throw new Error('the position is not needed here'); };

describe('rollTo (a counting digit only rolls forward)', () => {
  it('rolls 9 -> 0 on to the duplicate 0 at index 10, not back through 8, 7, 6', () => {
    expect(rollTo(9, still, 0, true)).toEqual({ to: 10 });
    expect(rollTo(8, still, 2, true)).toEqual({ to: 12 }); // a jump of several
  });

  it('carries on in the second run until it is put back', () => {
    expect(rollTo(10, still, 1, true)).toEqual({ to: 11 });
  });

  it('jumps back one run, unseen, when it wraps again before that', () => {
    expect(rollTo(19, () => 18.5, 0, true)).toEqual({ to: 10, from: 8.5 });
  });

  it('rolls backward when the count falls', () => {
    expect(rollTo(5, still, 3, false)).toEqual({ to: 3 });
    expect(rollTo(12, () => 12, 1, false)).toEqual({ to: 1, from: 2 });
  });
});
