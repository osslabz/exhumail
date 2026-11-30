export function createProbeWorker(): Worker {
  return new Worker(new URL('./probeWorker.ts', import.meta.url), {
    type: 'module',
  });
}

export function createPingWorker(): Worker {
  return new Worker(new URL('./pingWorker.ts', import.meta.url), {
    type: 'module',
  });
}

export const PING_WORKER_KIND = 'module worker from a same-origin file';
