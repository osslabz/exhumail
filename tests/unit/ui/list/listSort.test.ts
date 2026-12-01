import { describe, expect, it } from 'vitest';
import {
  dateSortAfterClick,
  effectiveSort,
} from '../../../../src/ui/list/listSort.ts';

describe('list sort', () => {
  it('falls back to newest without ranked terms', () => {
    expect(effectiveSort('relevance', false)).toBe('newest');
    expect(effectiveSort('relevance', true)).toBe('relevance');
    expect(effectiveSort('oldest', true)).toBe('oldest');
    expect(effectiveSort('oldest', false)).toBe('oldest');
    expect(effectiveSort('newest', true)).toBe('newest');
  });

  it('flips the date sort', () => {
    expect(dateSortAfterClick('newest')).toBe('oldest');
    expect(dateSortAfterClick('oldest')).toBe('newest');
    expect(dateSortAfterClick('relevance')).toBe('newest');
  });
});
