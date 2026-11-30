import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import type { ProbeReport } from '../../src/probe/report';
import { expect, SINGLE_FILE_PATH, test } from './fixtures';

const PROBE_OUTPUT_DIR = fileURLToPath(
  new URL('../../test-results/probe/', import.meta.url),
);
const PROBE_TIMEOUT_MS = 60_000;

async function runPhase(page: Page, url: string): Promise<ProbeReport> {
  await page.goto(url);
  await page.waitForFunction(() => window.__probe !== undefined, undefined, {
    timeout: PROBE_TIMEOUT_MS,
  });
  return page.evaluate(() => window.__probe!);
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
