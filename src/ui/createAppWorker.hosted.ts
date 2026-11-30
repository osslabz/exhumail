export function createAppWorker(): Worker {
  return new Worker(new URL('../worker/appWorker.ts', import.meta.url), {
    type: 'module',
  });
}
