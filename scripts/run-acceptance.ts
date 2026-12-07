import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Its own process group, so no signal to the runner's group reaches Playwright except as the SIGINT below.
const supervisor = spawn(
  process.execPath,
  [
    fileURLToPath(
      new URL('acceptance/superviseAcceptance.ts', import.meta.url),
    ),
    ...process.argv.slice(2),
  ],
  { stdio: ['pipe', 'inherit', 'inherit'], detached: true },
);

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const) {
  process.on(signal, () => supervisor.kill('SIGINT'));
}

supervisor.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
