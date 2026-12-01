import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

// The browser profile and Playwright's error-context files hold the archive's message text, so they go whatever the outcome.
const OUTPUT_DIR = 'test-results';

const playwright = spawn(
  'playwright',
  ['test', '--project=acceptance', ...process.argv.slice(2)],
  { stdio: 'inherit' },
);

// Ctrl+C reaches Playwright too; it tears down its fixtures, and this script cleans up once it has exited.
process.on('SIGINT', () => {});
process.on('SIGTERM', () => playwright.kill('SIGTERM'));

playwright.on('exit', (code, signal) => {
  rmSync(OUTPUT_DIR, { recursive: true, force: true });
  process.exitCode = code ?? (signal ? 1 : 0);
});
