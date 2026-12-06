import { describe, expect, it } from 'vitest';
import { textRuns } from '../../../../src/ui/reader/textSegments.ts';
import {
  growthRatio,
  MAX_LINEAR_GROWTH_RATIO,
} from '../../helpers/growthRatio';

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('textRuns', () => {
  it('splits many links and marks in linear time', () => {
    const ranges = (count: number) => {
      const text = 'ab '.repeat(count);
      const links = Array.from({ length: count }, (_, index) => ({
        start: index * 3,
        end: index * 3 + 2,
        href: 'https://a.example/',
      }));
      const marks = Array.from({ length: count }, (_, index) => ({
        start: index * 3 + 1,
        end: index * 3 + 3,
      }));
      return { text, links, marks };
    };
    expect(
      growthRatio(
        ({ text, links, marks }) => textRuns(text, links, marks),
        ranges,
        16_000,
      ),
    ).toBeLessThan(MAX_LINEAR_GROWTH_RATIO);
  });
});
