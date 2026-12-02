import { describe, expect, it } from 'vitest';
import { focusAfterRemoval } from '../../../../src/ui/start/removalFocus.ts';

describe('focusAfterRemoval', () => {
  it('moves to the next archive', () => {
    expect(focusAfterRemoval(['a', 'b', 'c'], 'b')).toBe('c');
  });

  it('moves to the previous archive from the last', () => {
    expect(focusAfterRemoval(['a', 'b'], 'b')).toBe('a');
  });

  it('has no archive left to move to', () => {
    expect(focusAfterRemoval(['a'], 'a')).toBeUndefined();
  });
});
