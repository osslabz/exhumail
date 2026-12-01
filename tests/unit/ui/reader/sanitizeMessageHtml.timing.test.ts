import { describe, expect, it } from 'vitest';
import { hideBaseElements } from '../../../../src/ui/reader/sanitizeMessageHtml';
import { growthRatio, MAX_LINEAR_GROWTH_RATIO } from '../../growthRatio';

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('hideBaseElements', () => {
  it('renames base elements in linear time', () => {
    const hostile = (repeats: number) => '<base x'.repeat(repeats);
    expect(
      growthRatio(hideBaseElements, hostile(10_000), hostile(40_000)),
    ).toBeLessThan(MAX_LINEAR_GROWTH_RATIO);
  });
});
