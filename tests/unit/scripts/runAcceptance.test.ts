import { spawn, type ChildProcess } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPTS = fileURLToPath(new URL('../../../scripts/', import.meta.url));
const SCRIPT = join(SCRIPTS, 'run-acceptance.ts');

// Stands in for Playwright: records its pid, its parent's and the first signal it gets, then exits as Playwright does after its teardown.
const FAKE_PLAYWRIGHT = `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
  process.on(signal, () => {
    writeFileSync('signal', signal, { flag: 'wx' });
    process.exit(130);
  });
}
if (process.env.FAKE_EXIT_CODE) {
  console.log('fake output');
  process.exit(Number(process.env.FAKE_EXIT_CODE));
}
writeFileSync('pids', process.pid + ' ' + process.ppid);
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

/** The fake and the supervisor that started it, once the fake runs. */
function fakeAndSupervisor(): number[] {
  const file = join(dir, 'pids');
  const pids = existsSync(file)
    ? readFileSync(file, 'utf8').split(' ').map(Number)
    : [];
  return pids.length === 2 && pids.every((pid) => pid > 0) ? pids : [];
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// A failed test must not leave the fake running.
afterEach(() => {
  for (const pid of [runner?.pid, ...fakeAndSupervisor()]) {
    if (pid !== undefined && isRunning(pid)) process.kill(pid, 'SIGKILL');
  }
  runner = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 4000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function spawnRunner(
  env: Record<string, string> = {},
  script = SCRIPT,
): ChildProcess {
  runner = spawn(process.execPath, [script], {
    cwd: dir,
    env: {
      ...process.env,
      ...env,
      PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH ?? ''}`,
    },
    // Its own group, as under npm in a terminal, so the test can signal the whole group.
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return runner;
}

async function startRunner(): Promise<ChildProcess> {
  const child = spawnRunner();
  await until(() => fakeAndSupervisor().length === 2);
  return child;
}

const exited = (child: ChildProcess) =>
  new Promise<number | null>((resolve) => child.once('exit', resolve));

const CATCHABLE = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const;
const CASES = [
  ...(['runner', 'process group'] as const).flatMap((target) =>
    [...CATCHABLE, 'SIGKILL' as const].map((signal) => [signal, target]),
  ),
  ...CATCHABLE.map((signal) => [signal, 'supervisor']),
] as [NodeJS.Signals, 'runner' | 'process group' | 'supervisor'][];

describe('run-acceptance', () => {
  it('passes on Playwright output and exit code, then cleans up', async () => {
    const child = spawnRunner({ FAKE_EXIT_CODE: '3' });
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));

    // `close` waits for the output too, `exit` may not.
    const code = await new Promise((resolve) => child.once('close', resolve));

    expect(code).toBe(3);
    expect(output).toBe('fake output\n');
    expect(existsSync(join(dir, 'test-results'))).toBe(false);
    expect(existsSync(join(dir, 'playwright-report'))).toBe(false);
  });

  it('starts from a checkout whose path needs percent-encoding in a URL', async () => {
    const scripts = join(dir, 'check out ü', 'scripts');
    for (const file of [
      'run-acceptance.ts',
      'acceptance/superviseAcceptance.ts',
    ]) {
      mkdirSync(dirname(join(scripts, file)), { recursive: true });
      copyFileSync(join(SCRIPTS, file), join(scripts, file));
    }
    const child = spawnRunner(
      { FAKE_EXIT_CODE: '3' },
      join(scripts, 'run-acceptance.ts'),
    );

    expect(await exited(child)).toBe(3);
  });

  it.each(CASES)(
    'stops Playwright through SIGINT on %s to the %s and leaves nothing behind',
    async (signal, target) => {
      const child = await startRunner();
      const [fake = 0, supervisor = 0] = fakeAndSupervisor();
      const exit = exited(child);
      const pid = child.pid ?? 0;
      const targets = { runner: pid, 'process group': -pid, supervisor };

      process.kill(targets[target], signal);

      await until(
        () =>
          !existsSync(join(dir, 'test-results')) &&
          !existsSync(join(dir, 'playwright-report')) &&
          !isRunning(fake) &&
          !isRunning(supervisor),
      );
      expect(readFileSync(join(dir, 'signal'), 'utf8')).toBe('SIGINT');
      expect(await exit).toBe(signal === 'SIGKILL' ? null : 130);
    },
  );
});
