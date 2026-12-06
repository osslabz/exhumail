import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIXTURE_DIRS, openViaInput } from './helpers/archiveFixtures';
import { expect, test } from './helpers/fixtures';
import { writeLargeSparseArchive } from './helpers/generatedArchives';
import { control } from './helpers/controls';

let tempDir: string;
let largeArchiveDir: string;

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'exhumail-e2e-'));
  largeArchiveDir = writeLargeSparseArchive(tempDir);
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

test('warns before indexing a large archive in memory mode', async ({
  page,
  appUrl,
  support,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, largeArchiveDir);
  await expect(page.getByTestId('archive-name')).toBeVisible();

  await expect(page.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    support.storageMode,
  );

  const warning = page.getByTestId('memory-warning');
  if (support.storageMode === 'memory') {
    await expect(warning).toContainText('1.1 GB');
    await page.getByRole('button', { name: 'Index in memory anyway' }).click();
    await expect(warning).toHaveCount(0);
  } else {
    await expect(warning).toHaveCount(0);
  }

  await control(page, 'cancelIndex').click();
  await expect(page.getByTestId('index-status')).toHaveText(
    'Indexing canceled.',
  );
});

test('does not warn for a small archive in memory mode', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  await expect(page.getByTestId('archive-name')).toBeVisible();
  await expect(page.getByTestId('memory-warning')).toHaveCount(0);
});
