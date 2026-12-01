import { describe, expect, it } from 'vitest';
import { moveSelection } from '../../../../src/ui/list/listNavigation.ts';

describe('list navigation', () => {
  it('moves and clamps the selection', () => {
    expect(moveSelection(null, 'next-message', 10, 5)).toBe(0);
    expect(moveSelection(null, 'previous-message', 10, 5)).toBe(0);
    expect(moveSelection(null, 'first-message', 10, 5)).toBe(0);
    expect(moveSelection(null, 'page-down', 10, 5)).toBe(0);
    expect(moveSelection(null, 'page-up', 10, 5)).toBe(0);
    expect(moveSelection(null, 'last-message', 10, 5)).toBe(9);
    expect(moveSelection(9, 'next-message', 10, 5)).toBe(9);
    expect(moveSelection(3, 'next-message', 10, 5)).toBe(4);
    expect(moveSelection(0, 'previous-message', 10, 5)).toBe(0);
    expect(moveSelection(3, 'previous-message', 10, 5)).toBe(2);
    expect(moveSelection(3, 'page-down', 10, 5)).toBe(8);
    expect(moveSelection(8, 'page-down', 10, 5)).toBe(9);
    expect(moveSelection(2, 'page-up', 10, 5)).toBe(0);
    expect(moveSelection(7, 'page-up', 10, 5)).toBe(2);
    expect(moveSelection(4, 'first-message', 10, 5)).toBe(0);
    expect(moveSelection(4, 'last-message', 10, 5)).toBe(9);
    expect(moveSelection(4, 'next-message', 0, 5)).toBeNull();
    expect(moveSelection(null, 'last-message', 0, 5)).toBeNull();
  });

  it('clamps a current index beyond the shrunken list', () => {
    expect(moveSelection(20, 'previous-message', 10, 5)).toBe(9);
  });
});
