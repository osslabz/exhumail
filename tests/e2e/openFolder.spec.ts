import {
  EXPECTED_OUTLINES,
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
} from './archiveFixtures';
import { collectCspViolations } from './cspViolations';
import { expect, test } from './fixtures';

test.beforeEach(({ browserName, origin }) => {
  test.skip(origin === 'file' && browserName !== 'chromium');
});

test('opens the Thunderbird-like fixture and shows its folder tree', async ({
  page,
  appUrl,
}) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thunderbird);

  expect(await readFolderOutline(page)).toEqual(EXPECTED_OUTLINES.thunderbird);
  await expect(page.getByTestId('archive-name')).toHaveText(
    'thunderbird-profile',
  );
  await expect(page.getByTestId('scan-summary')).toHaveText(
    '6 mailboxes found, 19 files scanned.',
  );
  await expect(page.getByTestId('message-list-placeholder')).toHaveText(
    'Messages appear here once the archive is indexed.',
  );
  await expect(page.getByTestId('reader-placeholder')).toHaveText(
    'Select a message to read it.',
  );
  expect(await readViolations()).toEqual([]);
});

test('opens the The Bat!-like fixture', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thebat);

  expect(await readFolderOutline(page)).toEqual(EXPECTED_OUTLINES.thebat);
  await expect(page.getByTestId('scan-summary')).toHaveText(
    '3 mailboxes found, 5 files scanned, 1 folder skipped (index only).',
  );
});

test('reports no mail archive for a folder of noise and lets the user pick again', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.noArchive);

  await expect(page.getByTestId('no-archive')).toContainText(
    'No mail archive found in no-archive.',
  );
  await expect(page.getByTestId('scan-summary')).toHaveText(
    '0 mailboxes found, 5 files scanned.',
  );

  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  expect(await readFolderOutline(page)).toEqual(EXPECTED_OUTLINES.thunderbird);
});

test('close returns to the start screen', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  await page.getByTestId('close-archive').click();

  await expect(page.getByTestId('open-folder')).toBeVisible();
  await expect(page.getByTestId('folder-tree')).toHaveCount(0);
});
