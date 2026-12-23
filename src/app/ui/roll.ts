/**
 * Where a digit's strip should go. The strip is 0-9 twice over, so index 10 is a second "0": while the count rises,
 * 9 -> 0 carries on forward into the second run, and the strip is put back by 10 (unseen, the digit is the same)
 * once it has stopped. Falling counts (a row deleted, a new batch) roll backward, as a counter should.
 * target: where the strip was last sent; at(): where it is right now, asked only if it must jump.
 * from: put it there first, without a transition.
 */
export function rollTo(target: number, at: () => number, digit: number, up: boolean): { to: number; from?: number } {
  const back = () => Math.max(0, at() - 10); // the same picture, one run earlier
  if (!up) return target < 10 ? { to: digit } : { to: digit, from: back() };
  if (digit >= target % 10) return { to: target < 10 ? digit : 10 + digit };
  // wraps; if it has not been put back since the last wrap (counts arriving faster than the roll), put it back now
  return target < 10 ? { to: 10 + digit } : { to: 10 + digit, from: back() };
}
