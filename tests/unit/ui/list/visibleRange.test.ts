import { describe, expect, it } from 'vitest';
import { visibleRange } from '../../../../src/ui/list/visibleRange.ts';

describe('visibleRange', () => {
  it('computes the visible range with overscan', () => {
    expect(visibleRange(0, 280, 1000)).toEqual({ start: 0, end: 20 });
    expect(visibleRange(2800, 280, 1000)).toEqual({ start: 90, end: 120 });
    expect(visibleRange(27_720, 280, 1000)).toEqual({ start: 980, end: 1000 });
    expect(visibleRange(0, 280, 0)).toEqual({ start: 0, end: 0 });
  });
});
