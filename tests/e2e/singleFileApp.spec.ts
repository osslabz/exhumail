import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { FIXTURE_DIRS, openViaInput, waitForIndex } from './archiveFixtures';
import { collectCspViolations } from './cspViolations';
import { expect, test } from './fixtures';
import { expectIndexGone } from './rememberedRecords';

test.skip(({ origin }) => origin !== 'file');

test.use({ viewport: { width: 1600, height: 900 } });

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

async function openReaderCases(page: Page, appUrl: string): Promise<void> {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
}

test('indexes, searches, reads and exports from disk', async ({
  page,
  appUrl,
  browserName,
}) => {
  test.skip(
    browserName === 'webkit',
    'WebKit from file:// cannot read a File inside the worker (I/O read operation failed); see docs/browser-support.md, Findings.',
  );
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);

  await page.getByTestId('search-input').fill('Stromrechnung');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await rowBySubject(page, 'Plain text note').click();
  await expect(page.getByTestId('header-subject')).toHaveText(
    'Plain text note',
  );

  const downloading = page.waitForEvent('download');
  await page.getByTestId('download-eml').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Plain text note.eml');
  expect(readFileSync(await download.path()).toString()).toContain(
    'Subject: Plain text note',
  );
  expect(await violations()).toEqual([]);
});

test('keeps the index across a reload in Firefox', async ({
  page,
  appUrl,
  browserName,
}) => {
  test.skip(
    browserName !== 'firefox',
    'Only Firefox persists the index from file://; the other engines fall back to memory.',
  );
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);

  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Reopen reader-cases' }).click();

  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
  await expect(page.getByTestId('index-progress')).toHaveCount(0);
  expect(await violations()).toEqual([]);
});

test('removes a remembered archive from disk', async ({
  page,
  appUrl,
  browserName,
}) => {
  test.skip(
    browserName === 'webkit',
    'WebKit from file:// cannot read a File inside the worker (I/O read operation failed); see docs/browser-support.md, Findings.',
  );
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);
  await page.getByTestId('close-archive').click();
  const storageMode = await page.getByTestId('storage-mode').innerText();

  await page.getByRole('button', { name: 'Remove reader-cases' }).click();
  await page.getByTestId('remove-archive-confirm').click();

  await expect(page.getByTestId('remembered-archive')).toHaveCount(0);
  await expect(page.getByTestId('start-notice')).toHaveText(
    'Removed reader-cases from this browser.',
  );
  if (storageMode === 'opfs-sahpool') {
    await expectIndexGone(page, appUrl, 'reader-cases');
  }
  expect(await violations()).toEqual([]);
});
