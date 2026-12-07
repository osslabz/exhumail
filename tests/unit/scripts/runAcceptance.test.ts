import { spawn, type ChildProcess } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = new URL('../../../scripts/run-acceptance.ts', import.meta.url)
  .pathname;

// Stands in for Playwright: records the first signal it gets, then exits like Playwright does after its teardown.
const FAKE_PLAYWRIGHT = `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    writeFileSync('signal', signal, { flag: 'wx' });
    process.exit(130);
  });
}
writeFileSync('ready', String(process.pid));
setInterval(() => undefined, 1000);
`;

let dir: string;
let runner: ChildProcess | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'exhumail-run-acceptance-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'playwright'), FAKE_PLAYWRIGHT);
  chmodSync(join(bin, 'playwright'), 0o755);
  mkdirSync(join(dir, 'test-results'));
  mkdirSync(join(dir, 'playwright-report'));
});

function fakePid(): number | undefined {
  const ready = join(dir, 'ready');
  const pid = existsSync(ready) ? Number(readFileSync(ready, 'utf8')) : 0;
  return pid > 0 ? pid : undefined;
}

// A failed test must not leave the fake running.
function killQuietly(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

afterEach(() => {
  if (runner?.pid !== undefined) killQuietly(runner.pid);
  runner = undefined;
  const fake = fakePid();
  if (fake !== undefined) killQuietly(fake);
  rmSync(dir, { recursive: true, force: true });
});

async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function startRunner(): Promise<ChildProcess> {
  const child = spawn(process.execPath, [SCRIPT], {
    cwd: dir,
    env: {
      ...process.env,
      PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
    },
    // Its own group, as under npm in a terminal, so the test can signal the whole group.
    detached: true,
    stdio: 'ignore',
  });
  runner = child;
  await until(() => fakePid() !== undefined);
  return child;
}

const exited = (child: ChildProcess) =>
  new Promise<number | null>((resolve) => child.once('exit', resolve));

describe('run-acceptance', () => {
  it.each(['SIGTERM', 'SIGHUP', 'SIGINT'] as const)(
    'turns %s into the SIGINT Playwright tears down on, then cleans up',
    async (signal) => {
      const child = await startRunner();
      const exit = exited(child);

      child.kill(signal);

      expect(await exit).toBe(130);
      expect(readFileSync(join(dir, 'signal'), 'utf8')).toBe('SIGINT');
      expect(existsSync(join(dir, 'test-results'))).toBe(false);
      expect(existsSync(join(dir, 'playwright-report'))).toBe(false);
    },
  );

  it('keeps a signal to its process group from reaching Playwright directly', async () => {
    const child = await startRunner();
    const exit = exited(child);
    const pid = child.pid;
    if (pid === undefined) throw new Error('The runner has no pid');

    process.kill(-pid, 'SIGTERM');

    expect(await exit).toBe(130);
    expect(readFileSync(join(dir, 'signal'), 'utf8')).toBe('SIGINT');
  });
});
