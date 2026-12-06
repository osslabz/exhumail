import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { TOOLTIP_DELAY_MS } from '../../src/ui/tooltip/tooltip.ts';
import {
  FIXTURE_DIRS,
  folderItem,
  folderRow,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import {
  LONG_FOLDER_NAME,
  writeLargeMailboxArchive,
  writeLongFolderNameArchive,
} from './helpers/generatedArchives';

const RTL_FOLDER_NAME = 'תיקייה עם שם ארוך מדי שלא נכנס ברוחב של עמודת התיקיות';

let tempDir: string;

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'exhumail-tooltip-e2e-'));
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

skipFileOriginOutsideChromium();

test.use({ viewport: { width: 1600, height: 900 } });

async function openArchive(page: Page, appUrl: string) {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await expect(page.getByTestId('folders-pane')).toBeVisible();
}

async function openWithHeldTimers(page: Page, appUrl: string, dir: string) {
  await page.clock.install();
  await page.goto(appUrl);
  await openViaInput(page, dir);
  await waitForIndex(page);
}

const folderName = (page: Page, name: string) =>
  folderRow(page, name).getByTestId('folder-name');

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

  await expect(page.getByTestId('tooltip')).toHaveText('Search options');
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

test('shows a truncated folder name on hover', async ({ page, appUrl }) => {
  await openWithHeldTimers(
    page,
    appUrl,
    writeLongFolderNameArchive(mkdtempSync(join(tempDir, 'long-'))),
  );

  await folderName(page, LONG_FOLDER_NAME).hover();
  await page.clock.runFor(TOOLTIP_DELAY_MS);

  await expect(page.getByTestId('tooltip')).toHaveText(LONG_FOLDER_NAME);
});

test('shows no tooltip for a folder name that fits', async ({
  page,
  appUrl,
}) => {
  await openWithHeldTimers(page, appUrl, FIXTURE_DIRS.readerCases);

  await folderName(page, 'Inbox').hover();
  await page.clock.runFor(TOOLTIP_DELAY_MS);

  await expect(page.getByTestId('tooltip')).toBeHidden();
});

test('shows a truncated folder name on keyboard focus', async ({
  page,
  appUrl,
}) => {
  await openWithHeldTimers(
    page,
    appUrl,
    writeLongFolderNameArchive(mkdtempSync(join(tempDir, 'long-'))),
  );
  await page.getByRole('treeitem').first().focus();
  await expect(page.getByTestId('tooltip')).toBeHidden();

  await page.keyboard.press('ArrowDown');

  await expect(folderItem(page, LONG_FOLDER_NAME)).toBeFocused();
  await expect(page.getByTestId('tooltip')).toHaveText(LONG_FOLDER_NAME);
});

test('shows a right-to-left folder name in its direction', async ({
  page,
  appUrl,
}) => {
  await openWithHeldTimers(
    page,
    appUrl,
    writeLargeMailboxArchive(
      mkdtempSync(join(tempDir, 'rtl-')),
      RTL_FOLDER_NAME,
      1,
    ),
  );
  const name = folderName(page, RTL_FOLDER_NAME);
  await expect(name).toHaveCSS('direction', 'rtl');

  await name.hover();
  await page.clock.runFor(TOOLTIP_DELAY_MS);

  const tip = page.getByTestId('tooltip');
  await expect(tip).toHaveText(RTL_FOLDER_NAME);
  await expect(tip).toHaveCSS('direction', 'rtl');
});

test('keeps a long folder name inside a narrow window', async ({
  page,
  appUrl,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithHeldTimers(
    page,
    appUrl,
    writeLongFolderNameArchive(mkdtempSync(join(tempDir, 'long-'))),
  );
  await page.getByRole('button', { name: 'Folders', exact: true }).click();

  await folderName(page, LONG_FOLDER_NAME).hover();
  await page.clock.runFor(TOOLTIP_DELAY_MS);

  const tip = page.getByTestId('tooltip');
  await expect(tip).toHaveText(LONG_FOLDER_NAME);
  const box = await tip.boundingBox();
  if (!box) throw new Error('tooltip has no box');
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
});
