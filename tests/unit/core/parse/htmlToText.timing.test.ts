import { describe, expect, it } from 'vitest';
import { htmlToText } from '../../../../src/core/parse/htmlToText.ts';
import { growthRatio, MAX_LINEAR_GROWTH_RATIO } from '../../growthRatio.ts';

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('htmlToText', () => {
  it.each([
    ['<<<<', (n: number) => '<'.repeat(n), 1_000_000],
    [
      'an unterminated comment',
      (n: number) => '<!--' + 'a'.repeat(n),
      40_000_000,
    ],
    ['unterminated tags', (n: number) => '<a '.repeat(n), 300_000],
    ['unterminated quotes', (n: number) => '<a "'.repeat(n), 300_000],
    [
      'unclosed quoted values',
      (n: number) => '<a b="'.repeat(n) + '>',
      12_000_000,
    ],
    [
      'quoted greater-than signs',
      (n: number) => "<a x='>' ".repeat(n),
      100_000,
    ],
    ['unterminated scripts', (n: number) => '<script>'.repeat(n), 120_000],
    ['unterminated heads', (n: number) => '<head>'.repeat(n), 150_000],
    ['ampersands', (n: number) => '&#'.repeat(n), 500_000],
  ])('runs in linear time on %s', (_name, build, size) => {
    expect(growthRatio(htmlToText, build(size / 4), build(size))).toBeLessThan(
      MAX_LINEAR_GROWTH_RATIO,
    );
  });
});
