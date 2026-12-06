import { describe, expect, it } from 'vitest';
import { findTextLinks } from '../../../../src/ui/reader/plainTextLinks.ts';
import {
  growthRatio,
  MAX_LINEAR_GROWTH_RATIO,
} from '../../helpers/growthRatio';

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('findTextLinks', () => {
  it('reads a long word in linear time', () => {
    const word = (length: number) => `${'x'.repeat(length)} a@b.example`;
    expect(growthRatio(findTextLinks, word, 16_000)).toBeLessThan(
      MAX_LINEAR_GROWTH_RATIO,
    );
  });

  it('drops closing brackets in linear time', () => {
    const brackets = (length: number) =>
      `https://a.example/${')'.repeat(length)}`;
    expect(growthRatio(findTextLinks, brackets, 16_000)).toBeLessThan(
      MAX_LINEAR_GROWTH_RATIO,
    );
  });

  it('checks addresses against web addresses in linear time', () => {
    const many = (count: number) =>
      'https://a.example/ '.repeat(count) + 'b@c.example '.repeat(count);
    expect(growthRatio(findTextLinks, many, 16_000)).toBeLessThan(
      MAX_LINEAR_GROWTH_RATIO,
    );
  });
});
