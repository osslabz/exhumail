import { describe, expect, it } from 'vitest';
import { capture, elementAt } from '../../../src/core/indexedAccess';
import { defined } from '../../shared/defined';

describe('elementAt', () => {
  it('returns the element at an index inside the bounds', () => {
    expect(elementAt(['a', 'b'], 1)).toBe('b');
    expect(elementAt(Uint8Array.of(7, 8), 0)).toBe(7);
  });

  it('returns an element that is itself undefined', () => {
    expect(elementAt([undefined, 1], 0)).toBeUndefined();
  });

  it.each([-1, 2, 0.5, Number.NaN])('throws for index %s', (index) => {
    expect(() => elementAt(['a', 'b'], index)).toThrow(RangeError);
  });
});

describe('capture', () => {
  it('returns a group that took part in the match', () => {
    expect(capture(defined(/(a)(b)?/.exec('ab'), 'a match'), 2)).toBe('b');
  });

  it('throws for a group that did not take part in the match', () => {
    expect(() => capture(defined(/(a)|(b)/.exec('a'), 'a match'), 2)).toThrow(
      'capture group 2 did not take part in the match',
    );
  });

  it('throws for a group the pattern does not have', () => {
    expect(() => capture(defined(/(a)/.exec('a'), 'a match'), 3)).toThrow(
      'capture group 3 did not take part in the match',
    );
  });
});
