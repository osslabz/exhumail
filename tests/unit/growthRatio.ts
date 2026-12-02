// The large input is GROWTH_STEP times the small one: linear work grows about 16x and quadratic work about 256x,
// so a limit of 64 sits 4x from both and separates them without a wall-clock budget.
// A small step leaves too little room: cache and allocator effects alone stretch a linear ratio to about 2x its step.
// Samples count CPU time, not wall time: a runner that preempts the process for a few ms stretches the large input's long samples
// more often than the small input's short ones, which inflates a wall-clock ratio far past the step.
// Every sample runs the call until it lasts at least MIN_SAMPLE_MS, so timer resolution and a stray GC pause never decide the ratio.
// The call count is found after a warm-up call, because a cold first call (page faults, JIT) is several times slower than the rest.
const MIN_SAMPLE_MS = 30;
const RUNS = 9;

export const GROWTH_STEP = 16;
export const MAX_LINEAR_GROWTH_RATIO = 64;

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
