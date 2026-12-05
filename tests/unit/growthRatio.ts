// Every sample lasts at least this long, so timer resolution and a stray GC pause never decide the ratio.
const MIN_SAMPLE_MS = 30;
const RUNS = 9;

// Linear work grows about 16x and quadratic about 256x; a smaller step lets cache effects stretch a linear ratio 2x.
export const GROWTH_STEP = 16;
// Sits 4x from both linear and quadratic growth, so it separates them without a wall-clock budget.
export const MAX_LINEAR_GROWTH_RATIO = 64;

// CPU time, since a runner that preempts the process stretches long samples more often and inflates a wall-clock ratio.
function cpuMs(work: () => void): number {
  const started = process.cpuUsage();
  work();
  const used = process.cpuUsage(started);
  return (used.user + used.system) / 1000;
}

/** CPU milliseconds per call of the fastest sample, each sample lasting at least MIN_SAMPLE_MS. */
function bestCallMs<T>(work: (input: T) => unknown, input: T): number {
  const repeat = (calls: number) =>
    cpuMs(() => {
      for (let call = 0; call < calls; call++) work(input);
    });
  // A cold first call (page faults, JIT) is several times slower than the rest.
  work(input);
  let calls = 1;
  while (repeat(calls) < MIN_SAMPLE_MS) calls *= 2;
  let best = Infinity;
  for (let run = 0; run < RUNS; run++) best = Math.min(best, repeat(calls));
  return best / calls;
}

/** How much longer `work` takes on `build(largeSize)` than on the input GROWTH_STEP times smaller. */
export function growthRatio<T>(
  work: (input: T) => unknown,
  build: (size: number) => T,
  largeSize: number,
): number {
  const small = bestCallMs(work, build(largeSize / GROWTH_STEP));
  return bestCallMs(work, build(largeSize)) / small;
}
