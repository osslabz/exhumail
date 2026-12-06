import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import {
  expectIndexGone,
  keepsIndex,
  openReaderCases,
  readRecords,
  rememberWithoutIndex,
  reopenFromIndex,
} from './helpers/rememberedRecords';

skipFileOriginOutsideChromium();

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

const POOL_EXPLANATION =
  'Exhumail deletes its index and forgets the folder in this browser. Your mail files are not touched.';
const MEMORY_EXPLANATION =
  'Exhumail forgets the folder in this browser. Your mail files are not touched.';

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

async function seed(
  page: Page,
  appUrl: string,
  archives: [id: string, lastOpenedAt: number][],
): Promise<void> {
  await page.goto(appUrl);
  for (const [id, lastOpenedAt] of archives) {
    await rememberWithoutIndex(page, id, lastOpenedAt);
  }
  await page.goto(appUrl);
}

const removeButton = (page: Page, name: string) =>
  page.getByRole('button', { name: `Remove ${name}` });

async function removeAndConfirm(page: Page, name: string): Promise<void> {
  await removeButton(page, name).click();
  await page.getByTestId('remove-archive-confirm').click();
}

async function expectRemoved(page: Page, name: string): Promise<void> {
  await expect(page.getByTestId('start-notice')).toHaveText(
    `Removed ${name} from this browser.`,
  );
}

test('removes an archive and says so', async ({ page, appUrl }) => {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await page.getByTestId('close-archive').click();
  const storageMode = await page
    .getByTestId('storage-mode')
    .getAttribute('data-mode');

  await removeButton(page, 'reader-cases').click();

  const dialog = page.getByTestId('remove-archive-dialog');
  await expect(dialog).toHaveJSProperty('open', true);
  await expect(dialog).toContainText('Remove reader-cases from Exhumail?');
  await expect(dialog).toContainText(
    storageMode === 'opfs-sahpool' ? POOL_EXPLANATION : MEMORY_EXPLANATION,
  );
  await page.getByTestId('remove-archive-confirm').click();

  await expect(page.getByTestId('remembered-archive')).toHaveCount(0);
  await expectRemoved(page, 'reader-cases');
  expect(await readRecords(page)).toEqual([]);
  await expect(page.getByTestId('open-folder')).toBeFocused();
  expect(await violations()).toEqual([]);
});

test("focuses the closed archive's Reopen button", async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);

  await page.getByRole('button', { name: 'Close archive' }).click();

  await expect(
    page.getByRole('button', { name: 'Reopen reader-cases' }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(false);
});

test.describe('with a persistent index', () => {
  test.skip(({ browserName, origin }) => !keepsIndex({ browserName, origin }));

  test('deletes the index from the pool', async ({ page, appUrl }) => {
    const violations = await collectCspViolations(page);
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await page.getByTestId('close-archive').click();

    await removeAndConfirm(page, 'reader-cases');
    await expectRemoved(page, 'reader-cases');

    await expectIndexGone(page, appUrl, 'reader-cases');
    expect(await violations()).toEqual([]);
  });

  test('removes an archive after a reopen found no mail', async ({
    page,
    appUrl,
  }) => {
    const violations = await collectCspViolations(page);
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();
    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.noArchive);
    await page.getByTestId('folder-mismatch-accept').click();
    await expect(page.getByTestId('no-archive')).toBeVisible();

    await removeAndConfirm(page, 'reader-cases');
    await expectRemoved(page, 'reader-cases');

    await expectIndexGone(page, appUrl, 'reader-cases');
    expect(await violations()).toEqual([]);
  });
});

test.describe('without confirming', () => {
  const answers = [
    {
      name: 'Cancel',
      answer: (page: Page) =>
        page.getByTestId('remove-archive-dialog').getByText('Cancel').click(),
    },
    { name: 'Escape', answer: (page: Page) => page.keyboard.press('Escape') },
  ];

  for (const { name, answer } of answers) {
    test(`keeps everything on ${name}`, async ({ page, appUrl }) => {
      const violations = await collectCspViolations(page);
      await seed(page, appUrl, [['alpha', 1]]);
      const recordsBefore = await readRecords(page);

      await removeButton(page, 'alpha').focus();
      await page.keyboard.press('Enter');
      await answer(page);

      await expect(page.getByTestId('remove-archive-dialog')).toHaveJSProperty(
        'open',
        false,
      );
      await expect(page.getByTestId('remembered-archive')).toHaveCount(1);
      expect(await readRecords(page)).toEqual(recordsBefore);
      await expect(removeButton(page, 'alpha')).toBeFocused();
      expect(await violations()).toEqual([]);
    });
  }
});

test('removes with the keyboard and moves focus', async ({ page, appUrl }) => {
  const violations = await collectCspViolations(page);
  await seed(page, appUrl, [
    ['alpha', 3],
    ['beta', 2],
    ['gamma', 1],
  ]);
  const rows = page.getByTestId('remembered-archive');

  await removeButton(page, 'beta').focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByTestId('remove-archive-dialog').getByText('Cancel'),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');

  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('alpha');
  await expect(rows.nth(1)).toContainText('gamma');
  await expect(
    page.getByRole('button', { name: 'Reopen gamma' }),
  ).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(removeButton(page, 'gamma')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByTestId('remove-archive-dialog').getByText('Cancel'),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Reopen alpha' }),
  ).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(removeButton(page, 'alpha')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(
    page.getByTestId('remove-archive-dialog').getByText('Cancel'),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('open-folder')).toBeFocused();
  await expect(page.getByTestId('remembered-archives')).toHaveCount(0);
  expect(await violations()).toEqual([]);
});
