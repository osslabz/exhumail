// Linear work grows 4x when the input does and quadratic work 16x, so a ratio under 8 separates them without a wall-clock budget.
// Each sample repeats the call until it lasts several ms, so timer resolution never decides the ratio.
const MIN_SAMPLE_MS = 5;
const RUNS = 9;

export const MAX_LINEAR_GROWTH_RATIO = 8;

export function growthRatio<T>(
  work: (input: T) => unknown,
  smallInput: T,
  largeInput: T,
): number {
  const sample = (input: T, calls: number) => {
    const started = performance.now();
    for (let call = 0; call < calls; call++) work(input);
    return performance.now() - started;
  };
  const bestOf = (runs: number, input: T, calls: number) => {
    let best = Infinity;
    for (let run = 0; run < runs; run++)
      best = Math.min(best, sample(input, calls));
    return best;
  };
  const single = sample(smallInput, 1);
  const calls = Math.max(1, Math.ceil(MIN_SAMPLE_MS / Math.max(single, 0.01)));
  return bestOf(RUNS, largeInput, calls) / bestOf(RUNS, smallInput, calls);
}
