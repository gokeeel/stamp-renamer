import { initialTheme } from './theme';

describe('initialTheme (which theme a visit starts in)', () => {
  it("keeps the person's own choice from an earlier visit", () => {
    expect(initialTheme('dark', false)).toBe('dark');
    expect(initialTheme('light', true)).toBe('light');
  });

  it("follows the computer's light/dark setting until the person chooses", () => {
    expect(initialTheme(null, true)).toBe('dark');
    expect(initialTheme(null, false)).toBe('light');
    expect(initialTheme('purple', true)).toBe('dark'); // anything else stored is ignored
  });
});
