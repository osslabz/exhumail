import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import type { ProbeReport } from '../../src/probe/report';
import { defined } from '../shared/defined';
import { keepsIndex, SKIP_REASON } from './helpers/engineSupport';
import { DIST_SINGLE } from './helpers/buildOutput';
import { expect, type Origin, test } from './helpers/fixtures';

const PROBE_OUTPUT_DIR = fileURLToPath(
  new URL('../../test-results/probe/', import.meta.url),
);
const PROBE_TIMEOUT_MS = 60_000;
const PROBE_MISMATCH =
  'a probe result changed: update ENGINE_SUPPORT and docs/browser-support.md together';

const probeUrlFor = (origin: Origin, baseURL: string | undefined) =>
  origin === 'file'
    ? pathToFileURL(join(DIST_SINGLE, 'probe.html')).href
    : `${baseURL}/probe.html`;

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
  support,
}) => {
  test.setTimeout(3 * PROBE_TIMEOUT_MS);
  const probeUrl = probeUrlFor(origin, baseURL);

  await runPhase(page, `${probeUrl}?phase=1`);
  const phase2 = await runPhase(page, `${probeUrl}?phase=2`);

  mkdirSync(PROBE_OUTPUT_DIR, { recursive: true });
  writeFileSync(
    `${PROBE_OUTPUT_DIR}${browserName}-${origin}.json`,
    JSON.stringify(phase2, null, 2),
  );

  expect(phase2.build).toBe(origin === 'file' ? 'single' : 'hosted');
  expect(phase2.sqliteVersion).not.toBeNull();
  expect(
    Object.fromEntries(phase2.checks.map(({ id, status }) => [id, status])),
    PROBE_MISMATCH,
  ).toEqual(support.probe);
  expect([...phase2.cspViolations].sort(), PROBE_MISMATCH).toEqual(
    [...support.probeCspViolations].sort(),
  );
});

test('runs on its own storage pool beside an open app tab', async ({
  context,
  appUrl,
  origin,
  baseURL,
  support,
}) => {
  test.setTimeout(2 * PROBE_TIMEOUT_MS);
  test.skip(!keepsIndex(support), SKIP_REASON.needsKeptIndex);
  const app = await context.newPage();
  await app.goto(appUrl);
  await expect(app.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    support.storageMode,
  );

  const report = await runPhase(
    await context.newPage(),
    `${probeUrlFor(origin, baseURL)}?phase=1`,
  );

  expect(
    report.checks.find(({ id }) => id === 'sqlite.opfsSahpool'),
  ).toMatchObject({
    status: 'supported',
    detail: 'storage=opfs-sahpool',
  });
  await expect(app.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    support.storageMode,
  );
});
