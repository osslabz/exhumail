import PingWorker from './pingWorker.ts?worker&inline';
import ProbeWorker from './probeWorker.ts?worker&inline';

export function createProbeWorker(): Worker {
  return new ProbeWorker();
}

export function createPingWorker(): Worker {
  return new PingWorker();
}

export const PING_WORKER_KIND = 'inline iife worker from a blob URL';
