import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

// The browser profile and Playwright's error context hold the archive's message text, so they go whatever the outcome.
const OUTPUT_DIRS = ['test-results', 'playwright-report'];

// Detached, so a signal to this script's process group reaches Playwright only as the SIGINT below.
const playwright = spawn(
  'playwright',
  ['test', '--project=acceptance', ...process.argv.slice(2)],
  { stdio: 'inherit', detached: true },
);

// Playwright stops its web servers and fixtures on SIGINT; SIGTERM or SIGHUP kills it and leaves the servers running.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => playwright.kill('SIGINT'));
}

playwright.on('exit', (code, signal) => {
  for (const dir of OUTPUT_DIRS) rmSync(dir, { recursive: true, force: true });
  process.exitCode = code ?? (signal ? 1 : 0);
});
