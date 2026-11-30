import { cpus, totalmem } from 'node:os';

export function describeMachine(): string {
  const [cpu] = cpus();
  const memoryGb = Math.round(totalmem() / 1024 ** 3);
  return `${cpu.model}, ${cpus().length} cores, ${memoryGb} GB, ${process.platform}`;
}

export function describeHost(): string {
  return `${describeMachine()}, Node ${process.version}`;
}
