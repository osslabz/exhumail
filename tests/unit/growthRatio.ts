// Linear work grows 4x when the input does and quadratic work 16x, so a ratio under 8 separates them without a wall-clock budget.
// Samples count CPU time, not wall time: a runner that preempts the process for a few ms stretches the large input's long samples
// more often than the small input's short ones, which inflates a wall-clock ratio far past 4x.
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
    const started = process.cpuUsage();
    for (let call = 0; call < calls; call++) work(input);
    const used = process.cpuUsage(started);
    return (used.user + used.system) / 1000;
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
