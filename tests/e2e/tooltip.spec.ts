import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  folderRow,
  openViaInput,
  waitForIndex,
} from './archiveFixtures';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';

skipFileOriginOutsideChromium();

test.use({ viewport: { width: 1600, height: 900 } });

async function openArchive(page: Page, appUrl: string) {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await expect(page.getByTestId('folders-pane')).toBeVisible();
}

test('shows the label after hovering an icon button', async ({
  page,
  appUrl,
}) => {
  await openArchive(page, appUrl);

  await page.getByTestId('toggle-folders').hover();

  await expect(page.getByTestId('tooltip')).toBeVisible();
  await expect(page.getByTestId('tooltip')).toHaveText('Folder pane');
});

test('shows the shortcut for the shortcuts button', async ({
  page,
  appUrl,
}) => {
  await openArchive(page, appUrl);
  const button = page.getByTestId('open-shortcuts');

  await button.hover();

  const tip = page.getByTestId('tooltip');
  await expect(tip).toContainText('Keyboard shortcuts');
  await expect(tip.locator('kbd')).toHaveText('?');
  await expect(button).toHaveAttribute('aria-keyshortcuts', '?');
});

test('shows at once on keyboard focus', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);
  const target = page.getByTestId('toggle-folders');
  await page.getByTestId('search-input').focus();

  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) break;
  }

  await expect(target).toBeFocused();
  await expect(page.getByTestId('tooltip')).toHaveText('Folder pane', {
    timeout: 200,
  });
});

test('hides on Escape', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);
  await page.getByTestId('toggle-folders').hover();
  await expect(page.getByTestId('tooltip')).toBeVisible();

  await page.keyboard.press('Escape');

  await expect(page.getByTestId('tooltip')).toBeHidden();
});

test('hides when the pointer leaves the button', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);
  await page.getByTestId('toggle-folders').hover();
  await expect(page.getByTestId('tooltip')).toBeVisible();

  await page.getByTestId('message-list').hover();

  await expect(page.getByTestId('tooltip')).toBeHidden();
});

test('hides when Escape moves focus to the list', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);
  await waitForIndex(page);
  await page.getByTestId('toggle-folders').hover();
  await expect(page.getByTestId('tooltip')).toBeVisible();
  await page.getByTestId('search-input').focus();

  await page.keyboard.press('Escape');

  await expect(page.getByTestId('tooltip')).toBeHidden();
  await expect(page.getByTestId('message-list')).toBeFocused();
});

test('stays inside the viewport at the right edge', async ({
  page,
  appUrl,
}) => {
  await openArchive(page, appUrl);

  await page.getByTestId('close-archive').hover();

  const tip = page.getByTestId('tooltip');
  await expect(tip).toBeVisible();
  const box = await tip.boundingBox();
  if (!box) throw new Error('tooltip has no box');
  expect(box.x + box.width).toBeLessThanOrEqual(1600 - 8);
  expect(box.x).toBeGreaterThanOrEqual(8);
});

test('goes away when its button goes away', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);
  await page.getByTestId('close-archive').hover();
  await expect(page.getByTestId('tooltip')).toBeVisible();

  await page.getByTestId('close-archive').focus();
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('open-folder')).toBeVisible();
  await expect(page.getByTestId('tooltip')).toBeHidden();
});

test('keeps the accessible names', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);

  for (const name of [
    'Folder pane',
    'Reading pane',
    'Keyboard shortcuts',
    'Close archive',
  ]) {
    await expect(page.getByRole('button', { name })).toBeVisible();
  }
});

test('labels the search options button', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);

  await page.getByTestId('advanced-search-toggle').hover();

  await expect(page.getByTestId('tooltip')).toHaveText('Show search options');
});

test('labels the scope clear button', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);
  await folderRow(page, 'Archiv').click();

  await page.getByTestId('clear-scope').hover();

  await expect(page.getByTestId('tooltip')).toHaveText('Search all folders');
});

test('makes the search field at least 36px tall', async ({ page, appUrl }) => {
  await openArchive(page, appUrl);

  const box = await page.getByTestId('search-box').boundingBox();

  expect(box?.height).toBeGreaterThanOrEqual(36);
});
