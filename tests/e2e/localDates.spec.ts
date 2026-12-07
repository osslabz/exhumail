import type { Page } from '@playwright/test';
import {
  FIXTURE_NOW,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import { expect, sharedTempDir, test } from './helpers/fixtures';
import { writeNewYearArchive } from './helpers/generatedArchives';
import { rowBySubject, searchInput } from './helpers/messageList';
import { control } from './helpers/controls';

const sharedDir = sharedTempDir();
let archiveDir: string;

test.beforeAll(() => {
  archiveDir = writeNewYearArchive(sharedDir());
});

test.use({
  locale: 'de-DE',
  timezoneId: 'Europe/Berlin',
  viewport: { width: 1600, height: 900 },
});

async function openNewYearArchive(page: Page, appUrl: string): Promise<void> {
  await page.clock.setFixedTime(FIXTURE_NOW);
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

  await searchInput(page).fill('after:2020-01-01');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(rowBySubject(page, 'Just after midnight')).toBeVisible();
  await expect(rowBySubject(page, "New Year's noon")).toBeVisible();

  await searchInput(page).fill('before:2020-01-01');
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  await expect(rowBySubject(page, "Late on New Year's Eve")).toBeVisible();
});

test('the date fields of the search form pick local days', async ({
  page,
  appUrl,
}) => {
  await openNewYearArchive(page, appUrl);

  await control(page, 'advancedSearchToggle').click();
  await control(page, 'advDateFrom').fill('2020-01-01');
  await control(page, 'advDateTo').fill('2020-01-01');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await control(page, 'advDateFrom').fill('');
  await control(page, 'advDateTo').fill('2019-12-31');
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  await expect(rowBySubject(page, "Late on New Year's Eve")).toBeVisible();
});

test('the list shows the day the filter uses', async ({ page, appUrl }) => {
  await openNewYearArchive(page, appUrl);

  await expect(rowBySubject(page, 'Just after midnight')).toContainText(
    '01.01.2020',
  );
});
