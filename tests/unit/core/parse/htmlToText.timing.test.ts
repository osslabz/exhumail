import { describe, expect, it } from 'vitest';
import { htmlToText } from '../../../../src/core/parse/htmlToText.ts';

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('htmlToText', () => {
  // Linear work grows 4x when the input does and quadratic work 16x, so a ratio under 8 separates them without a wall-clock budget.
  // Each sample repeats the call until it lasts several ms, so timer resolution never decides the ratio.
  const MIN_SAMPLE_MS = 5;
  const sample = (html: string, calls: number) => {
    const started = performance.now();
    for (let call = 0; call < calls; call++) htmlToText(html);
    return performance.now() - started;
  };
  const callsPerSample = (html: string) => {
    const single = sample(html, 1);
    return Math.max(1, Math.ceil(MIN_SAMPLE_MS / Math.max(single, 0.01)));
  };
  const bestOf = (runs: number, html: string, calls: number) => {
    let best = Infinity;
    for (let run = 0; run < runs; run++)
      best = Math.min(best, sample(html, calls));
    return best;
  };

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
    const smallInput = build(size / 4);
    const calls = callsPerSample(smallInput);
    const small = bestOf(3, smallInput, calls);
    const large = bestOf(3, build(size), calls);
    expect(large / small).toBeLessThan(8);
  });
});
