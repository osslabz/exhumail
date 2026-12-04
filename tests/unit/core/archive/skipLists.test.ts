import { describe, expect, it } from 'vitest';
import { isSkippedDirectory } from '../../../../src/core/archive/skipLists.ts';

describe('isSkippedDirectory', () => {
  it('skips a listed directory beside prefs.js', () => {
    expect(
      isSkippedDirectory('cache2', new Set(['prefs.js', 'cache2', 'Mail'])),
    ).toBe(true);
  });

  it('walks a listed directory without prefs.js beside it', () => {
    expect(
      isSkippedDirectory('storage', new Set(['storage', 'MESSAGES.tbb'])),
    ).toBe(false);
  });

  it('matches names exactly', () => {
    expect(isSkippedDirectory('Cache2', new Set(['prefs.js', 'Cache2']))).toBe(
      false,
    );
    expect(isSkippedDirectory('cache2', new Set(['Prefs.js', 'cache2']))).toBe(
      false,
    );
  });
});
