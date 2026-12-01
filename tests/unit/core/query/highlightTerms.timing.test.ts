import { describe, expect, it } from 'vitest';
import { findHighlightRanges } from '../../../../src/core/query/highlightTerms';
import { growthRatio, MAX_LINEAR_GROWTH_RATIO } from '../../growthRatio';

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('findHighlightRanges', () => {
  it('folds a large text in linear time', () => {
    const textOf = (repeats: number) =>
      'Lorem ipsum dolor sit amet, Müller Rechnung 2020. '.repeat(repeats);
    const find = (text: string) =>
      findHighlightRanges(text, ['rechnung', 'muller']);
    expect(growthRatio(find, textOf(9_000), textOf(36_000))).toBeLessThan(
      MAX_LINEAR_GROWTH_RATIO,
    );
  });
});
