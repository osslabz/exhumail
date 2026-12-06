import type { Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openViaInput, waitForIndex } from './helpers/archiveFixtures';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import { writeNewYearArchive } from './helpers/generatedArchives';

skipFileOriginOutsideChromium();

let tempDir: string;
let archiveDir: string;

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'exhumail-local-dates-e2e-'));
  archiveDir = writeNewYearArchive(tempDir);
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

test.use({
  locale: 'de-DE',
  timezoneId: 'Europe/Berlin',
  viewport: { width: 1600, height: 900 },
});

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({ hasText: subject });

async function openNewYearArchive(page: Page, appUrl: string): Promise<void> {
  await page.clock.setFixedTime(new Date('2020-03-13T12:00:00Z'));
  await page.goto(appUrl);
  await openViaInput(page, archiveDir);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText('3 messages');
}

test('after: and before: cut days at local midnight', async ({
  page,
  appUrl,
}) => {
  await openNewYearArchive(page, appUrl);

  await page.getByTestId('search-input').fill('after:2020-01-01');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(rowBySubject(page, 'Just after midnight')).toBeVisible();
  await expect(rowBySubject(page, "New Year's noon")).toBeVisible();

  await page.getByTestId('search-input').fill('before:2020-01-01');
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  await expect(rowBySubject(page, "Late on New Year's Eve")).toBeVisible();
});

test('the date fields of the search form pick local days', async ({
  page,
  appUrl,
}) => {
  await openNewYearArchive(page, appUrl);

  await page.getByTestId('advanced-search-toggle').click();
  await page.getByTestId('adv-date-from').fill('2020-01-01');
  await page.getByTestId('adv-date-to').fill('2020-01-01');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
});

test('the list shows the day the filter uses', async ({ page, appUrl }) => {
  await openNewYearArchive(page, appUrl);

  await expect(rowBySubject(page, 'Just after midnight')).toContainText(
    '01.01.2020',
  );
});
