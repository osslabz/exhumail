import {
  EXPECTED_OUTLINES,
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
  waitForIndex,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { dropFileOn, reportsDropEffect } from './helpers/fileDrop';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';

skipFileOriginOutsideChromium();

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
  await waitForIndex(page);
  await expect(page.getByTestId('message-list')).toBeVisible();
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

test('shows a folder without mail as an error that says where to look', async ({
  page,
  appUrl,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.noArchive);

  const result = page
    .getByRole('alert')
    .filter({ has: page.getByTestId('no-archive') });
  await expect(result).toContainText('Pick the folder that holds your mail.');
  expect(
    await result.evaluate(
      (element) => getComputedStyle(element).borderLeftColor,
    ),
  ).toBe('rgb(209, 36, 47)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(result).toHaveCSS('border-left-color', 'rgb(248, 81, 73)');
  const resultBox = await result.boundingBox();
  const dropZoneBox = await page.getByTestId('drop-zone').boundingBox();
  if (!resultBox || !dropZoneBox) throw new Error('element has no box');
  expect(dropZoneBox.y - (resultBox.y + resultBox.height)).toBeGreaterThan(8);
  const help = page.getByTestId('folder-help');
  await expect(help).toHaveAttribute('open', '');
  for (const name of ['Thunderbird', 'Postbox', 'The Bat!']) {
    const term = help.getByRole('term').filter({ hasText: name });
    await expect(term).toBeVisible();
    await expect(term).toHaveCSS('font-weight', '600');
  }

  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  await expect(page.getByTestId('folder-tree')).toBeVisible();
  await page.getByTestId('close-archive').click();
  await expect(page.getByTestId('no-archive-result')).toHaveCount(0);
  await expect(page.getByTestId('folder-help')).not.toHaveAttribute('open', '');
});

test('close returns to the start screen', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  await page.getByTestId('close-archive').click();

  await expect(page.getByTestId('open-folder')).toBeVisible();
  await expect(page.getByTestId('folder-tree')).toHaveCount(0);
});

test('keeps the archive open when a file is dropped on it', async ({
  page,
  appUrl,
  browserName,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  await expect(page.getByTestId('folder-tree')).toBeVisible();

  const { dropEffect, ...cancelled } = await dropFileOn(
    page,
    '[data-testid="folder-tree"]',
  );
  expect(cancelled).toEqual({ dragoverCancelled: true, dropCancelled: true });
  if (reportsDropEffect(browserName)) expect(dropEffect).toBe('none');
  await expect(page.getByTestId('folder-tree')).toBeVisible();
  await expect(page.getByTestId('open-folder')).toHaveCount(0);
});
