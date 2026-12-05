import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import type { PaneLayout } from '../../src/ui/layout/paneLayout';
import {
  FIXTURE_DIRS,
  folderRow,
  openViaInput,
  waitForIndex,
} from './archiveFixtures';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import { writeLongFolderNameArchive } from './generatedArchives';

let tempDir: string;

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'exhumail-e2e-'));
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

skipFileOriginOutsideChromium();

test.use({ viewport: { width: 390, height: 844 } });

// The shared openReaderCases waits for a visible folder tree, which the narrow layout hides.
async function openReaderCases(page: Page, appUrl: string) {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
}

const back = (page: Page, label: string) =>
  page.getByRole('button', { name: label, exact: true });

const pageWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth);

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('element has no box');
  return box;
}

async function dragBy(page: Page, handle: Locator, dx: number) {
  const box = await boxOf(handle);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 5 });
  await page.mouse.up();
}

async function storedLayout(page: Page): Promise<Partial<PaneLayout>> {
  const raw = await page.evaluate(() =>
    localStorage.getItem('exhumail:layout'),
  );
  return JSON.parse(raw ?? 'null') as Partial<PaneLayout>;
}

async function expectNoSidewaysScroll(locator: Locator) {
  const { scrollWidth, clientWidth } = await locator.evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

/** Checks the list, the message and the folders: starts on the list and ends on the folders. */
async function expectEveryScreenFits(page: Page, width: number) {
  const reader = page.getByTestId('reader-pane');
  const folders = page.getByTestId('folders-pane');
  expect(await pageWidth(page)).toBe(width);

  await rowBySubject(page, 'Plain text note').click();
  await expect(reader).toBeVisible();
  expect(await pageWidth(page)).toBe(width);
  await expectNoSidewaysScroll(reader);

  await back(page, 'Messages').click();
  await back(page, 'Folders').click();
  await expect(folders).toBeVisible();
  expect(await pageWidth(page)).toBe(width);
  await expectNoSidewaysScroll(folders);
}

test('shows the message list alone, full width, under a top bar', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);

  const list = await boxOf(page.getByTestId('list-pane'));
  expect(list.x).toBe(0);
  expect(list.width).toBe(390);
  await expect(page.getByTestId('folders-pane')).toBeHidden();
  await expect(page.getByTestId('reader-pane')).toBeHidden();
  await expect(page.getByRole('separator')).toHaveCount(0);
  await expect(page.getByTestId('toggle-folders')).toHaveCount(0);
  await expect(page.getByTestId('toggle-reader')).toHaveCount(0);
  await expect(page.getByTestId('search-input')).toBeVisible();
  await expect(back(page, 'Folders')).toBeVisible();
  for (const testId of ['close-archive', 'open-shortcuts', 'status-bar']) {
    const box = await boxOf(page.getByTestId(testId));
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  expect(await pageWidth(page)).toBe(390);
});

test('goes back to the folders and into a chosen folder', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);

  await back(page, 'Folders').click();
  const folders = page.getByTestId('folders-pane');
  await expect(folders).toBeVisible();
  const box = await boxOf(folders);
  expect(box.x).toBe(0);
  expect(box.width).toBe(390);
  await expect(page.getByTestId('list-pane')).toBeHidden();
  await expect(page.getByTestId('search-input')).toBeHidden();
  await expect(back(page, 'Folders')).toHaveCount(0);
  await expect(back(page, 'Messages')).toHaveCount(0);
  await expect(
    page.locator('[role="treeitem"][aria-selected="true"]'),
  ).toBeFocused();

  await folderRow(page, 'Inbox').click();
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect(page.getByTestId('message-count')).toHaveText('3 messages');
  await expect(page.getByTestId('message-list')).toBeFocused();
});

test('opens a message from the list and goes back to it', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const reader = page.getByTestId('reader-pane');
  const row = rowBySubject(page, 'Plain text note');

  await row.click();
  await expect(reader).toBeVisible();
  const box = await boxOf(reader);
  expect(box.x).toBe(0);
  expect(box.width).toBe(390);
  await expect(page.getByTestId('header-subject')).toHaveText(
    'Plain text note',
  );
  await expect(page.getByTestId('list-pane')).toBeHidden();
  await expect(page.getByTestId('search-input')).toBeHidden();
  await expect(back(page, 'Messages')).toBeVisible();
  await expect(reader).toBeFocused();

  await back(page, 'Messages').click();
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('message-list')).toBeFocused();
});

test('ignores the second click of a double-click that opened a message', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const row = rowBySubject(page, 'Plain text note');
  await row.click();
  const link = await boxOf(page.getByTestId('download-eml'));
  await back(page, 'Messages').click();
  const rowBox = await boxOf(row);
  const top = Math.max(link.y, rowBox.y);
  const bottom = Math.min(link.y + link.height, rowBox.y + rowBox.height);
  // The second click can only reach the Download link where it overlaps the row.
  expect(bottom).toBeGreaterThan(top);
  const downloads: string[] = [];
  page.on('download', (download) =>
    downloads.push(download.suggestedFilename()),
  );

  await page.mouse.dblclick(link.x + link.width / 2, (top + bottom) / 2);
  await expect(page.getByTestId('reader-pane')).toBeVisible();
  await expect(page.getByTestId('header-subject')).toHaveText(
    'Plain text note',
  );
  await back(page, 'Messages').click();
  await expect(page.getByTestId('list-pane')).toBeVisible();
  expect(downloads).toEqual([]);
});

test('keeps the list where it was after reading a message', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const lastRow = page.locator(
    '[data-testid="message-row"][data-index="1203"]',
  );

  await page.getByTestId('message-list').focus();
  await page.keyboard.press('End');
  await expect(lastRow).toHaveAttribute('aria-selected', 'true');
  await lastRow.click();
  await expect(page.getByTestId('reader-pane')).toBeVisible();

  await back(page, 'Messages').click();
  await expect(lastRow).toBeInViewport();
});

test('shows rows after going back when the list scrolled just before it hid', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);

  // One task, so the scroll event fires after the click has hidden the list.
  await page.getByTestId('message-list').evaluate((list) => {
    list.scrollTop = 4000;
    list.querySelector<HTMLElement>('[data-index="5"]')?.click();
  });
  await expect(page.getByTestId('reader-pane')).toBeVisible();

  await back(page, 'Messages').click();
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect
    .poll(() =>
      page.getByTestId('message-list').evaluate((list) => {
        const box = list.getBoundingClientRect();
        const center = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return center?.closest('[data-testid="message-row"]') !== null;
      }),
    )
    .toBe(true);
});

test('has no sideways scroll on any screen', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);

  await page.getByTestId('advanced-search-toggle').click();
  await expect(page.getByTestId('advanced-search')).toBeVisible();
  expect(await pageWidth(page)).toBe(390);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('advanced-search')).toBeHidden();

  await page.getByTestId('open-shortcuts').click();
  const shortcuts = page.getByTestId('shortcuts-dialog');
  await expect(shortcuts).toHaveJSProperty('open', true);
  expect(await pageWidth(page)).toBe(390);
  await page.keyboard.press('Escape');
  await expect(shortcuts).toHaveJSProperty('open', false);

  await expectEveryScreenFits(page, 390);
});

test('fits a 200% zoom of a 1440 px window', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await openReaderCases(page, appUrl);

  await expectEveryScreenFits(page, 720);
});

test('shortens long names instead of scrolling sideways', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, writeLongFolderNameArchive(tempDir));
  await waitForIndex(page);

  await back(page, 'Folders').click();
  const folders = page.getByTestId('folders-pane');
  await expect(folders).toBeVisible();
  expect(await pageWidth(page)).toBe(390);
  await expectNoSidewaysScroll(folders);
  const name = await boxOf(page.getByTestId('archive-name'));
  expect(name.x + name.width).toBeLessThanOrEqual(390);
});

test("keeps the wide layout's pane sizes", async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await openReaderCases(page, appUrl);
  await dragBy(page, page.getByTestId('splitter-folders'), 100);
  await page.getByTestId('toggle-reader').click();
  await expect(page.getByTestId('reader-pane')).toBeHidden();
  const stored = await storedLayout(page);

  await page.setViewportSize({ width: 700, height: 900 });
  await rowBySubject(page, 'Plain text note').click();
  await expect(page.getByTestId('reader-pane')).toBeVisible();
  expect(await storedLayout(page)).toEqual(stored);

  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(page.getByTestId('reader-pane')).toBeHidden();
  expect((await boxOf(page.getByTestId('folders-pane'))).width).toBe(340);
  expect(await storedLayout(page)).toEqual(stored);
});
