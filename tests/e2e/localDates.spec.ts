import type { Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FIXTURE_NOW,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import { expect, test } from './helpers/fixtures';
import { writeNewYearArchive } from './helpers/generatedArchives';
import { rowBySubject, searchInput } from './helpers/messageList';
import { control } from './helpers/controls';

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
