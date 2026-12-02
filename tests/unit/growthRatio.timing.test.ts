import { describe, expect, it } from 'vitest';
import { growthRatio, MAX_LINEAR_GROWTH_RATIO } from './growthRatio.ts';

function sumPairs(size: number): number {
  let sum = 0;
  for (let outer = 0; outer < size; outer++)
    for (let inner = 0; inner < size; inner++) sum += (outer ^ inner) & 1;
  return sum;
}

function sumSingles(size: number): number {
  let sum = 0;
  for (let index = 0; index < size * 1_000; index++) sum += index & 1;
  return sum;
}

const sizeItself = (size: number) => size;

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('growthRatio', () => {
  it('keeps linear work under the limit', () => {
    expect(growthRatio(sumSingles, sizeItself, 8_000)).toBeLessThan(
      MAX_LINEAR_GROWTH_RATIO,
    );
  });

  it('puts quadratic work over the limit', () => {
    expect(growthRatio(sumPairs, sizeItself, 8_000)).toBeGreaterThan(
      MAX_LINEAR_GROWTH_RATIO,
    );
  });
});
