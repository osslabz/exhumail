import { describe, expect, it } from 'vitest';
import { byPath } from '../../../src/core/pathOrder';

describe('byPath', () => {
  it('orders by UTF-16 code unit', () => {
    const sorted = ['b', 'B', 'ä', 'a', 'Z']
      .map((path) => ({ path }))
      .sort(byPath);
    expect(sorted.map(({ path }) => path)).toEqual(['B', 'Z', 'a', 'b', 'ä']);
  });

  it('returns zero for equal paths', () => {
    expect(byPath({ path: 'x' }, { path: 'x' })).toBe(0);
  });
});
