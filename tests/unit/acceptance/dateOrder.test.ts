import { describe, expect, it } from 'vitest';
import { isOldestFirst } from '../../../tests/acceptance/dateOrder';

const JAN = '2020-01-01T00:00:00.000Z';
const FEB = '2020-02-01T00:00:00.000Z';

describe('isOldestFirst', () => {
  it('accepts dates that never decrease', () => {
    expect(isOldestFirst([JAN, JAN, FEB], 3)).toBe(true);
  });

  it('rejects a decrease', () => {
    expect(isOldestFirst([FEB, JAN], 2)).toBe(false);
  });

  it('accepts empty dates only at the end', () => {
    expect(isOldestFirst([JAN, FEB, '', ''], 4)).toBe(true);
    expect(isOldestFirst([JAN, '', FEB], 3)).toBe(false);
  });

  it('rejects fewer rows than expected, so nothing passes vacuously', () => {
    expect(isOldestFirst([], 3)).toBe(false);
    expect(isOldestFirst([JAN, FEB], 3)).toBe(false);
  });

  it('accepts no rows when none are expected', () => {
    expect(isOldestFirst([], 0)).toBe(true);
  });
});
