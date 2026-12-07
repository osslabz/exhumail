import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

// Its own folder, so Playwright's clearing at the start and ours at the end spare the bench and probe results beside it.
const OUTPUT_DIR = 'test-results/acceptance';
// The browser profile, Playwright's error context and any HTML report hold the archive's message text, so they go whatever the outcome.
const OUTPUT_DIRS = [OUTPUT_DIR, 'playwright-report'];

// Piped, so a reader that died with the runner fails these writes instead of crashing Playwright before its teardown.
const playwright = spawn(
  'playwright',
  [
    'test',
    '--project=acceptance',
    `--output=${OUTPUT_DIR}`,
    ...process.argv.slice(2),
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', () => undefined);
}
playwright.stdout.on('data', (chunk: Buffer) => process.stdout.write(chunk));
playwright.stderr.on('data', (chunk: Buffer) => process.stderr.write(chunk));

// Playwright stops its web servers and fixtures on SIGINT; other signals kill it and leave the servers running.
const stop = () => playwright.kill('SIGINT');
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const) {
  process.on(signal, stop);
}
// The runner holds the other end of stdin, so its end means the runner is gone, even after a SIGKILL.
process.stdin.on('close', stop);
process.stdin.resume();

// After `close`, once Playwright's output is all relayed; no `process.exit`, which could cut the writes still queued for a pipe.
playwright.on('close', (code, signal) => {
  for (const dir of OUTPUT_DIRS) rmSync(dir, { recursive: true, force: true });
  process.exitCode = code ?? (signal ? 1 : 0);
  process.stdin.destroy();
});
