import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import type { ProbeReport } from '../../src/probe/report';
import { defined } from '../unit/helpers/defined';
import { expect, SINGLE_FILE_PATH, test } from './helpers/fixtures';

const PROBE_OUTPUT_DIR = fileURLToPath(
  new URL('../../test-results/probe/', import.meta.url),
);
const PROBE_TIMEOUT_MS = 60_000;

async function runPhase(page: Page, url: string): Promise<ProbeReport> {
  await page.goto(url);
  await page.waitForFunction(() => window.__probe !== undefined, undefined, {
    timeout: PROBE_TIMEOUT_MS,
  });
  return defined(await page.evaluate(() => window.__probe), 'a probe report');
}

test('probe records capabilities across a reload', async ({
  page,
  browserName,
  origin,
  baseURL,
}) => {
  test.setTimeout(3 * PROBE_TIMEOUT_MS);
  const probeUrl =
    origin === 'file'
      ? pathToFileURL(`${dirname(SINGLE_FILE_PATH)}/probe.html`).href
      : `${baseURL}/probe.html`;

  const phase1 = await runPhase(page, `${probeUrl}?phase=1`);
  const phase2 = await runPhase(page, `${probeUrl}?phase=2`);
  expect(phase1.checks.length).toBeGreaterThan(0);
  expect(phase2.checks.length).toBeGreaterThan(0);

  mkdirSync(PROBE_OUTPUT_DIR, { recursive: true });
  writeFileSync(
    `${PROBE_OUTPUT_DIR}${browserName}-${origin}.json`,
    JSON.stringify(phase2, null, 2),
  );
});

test('runs on its own storage pool beside an open app tab', async ({
  context,
  browserName,
  origin,
  baseURL,
}) => {
  test.setTimeout(2 * PROBE_TIMEOUT_MS);
  test.skip(
    !['chromium', 'firefox'].includes(browserName) || origin !== 'http',
    'only Chromium and Firefox over http give the app an OPFS pool (docs/browser-support.md)',
  );
  const app = await context.newPage();
  await app.goto('/');
  await expect(app.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
  );

  const report = await runPhase(
    await context.newPage(),
    `${baseURL}/probe.html?phase=1`,
  );

  expect(
    report.checks.find(({ id }) => id === 'sqlite.opfsSahpool'),
  ).toMatchObject({
    status: 'supported',
    detail: 'storage=opfs-sahpool',
  });
  await expect(app.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
  );
});
