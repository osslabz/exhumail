import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import type { PaneLayout } from '../../src/ui/layout/paneLayout';
import {
  FIXTURE_DIRS,
  folderItem,
  folderRow,
  openIndexDetails,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import {
  UNBROKEN_FOLDER_NAME,
  writeLargeMailboxArchive,
  writeLongFolderNameArchive,
} from './helpers/generatedArchives';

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

const row = (page: Page, index: number) =>
  page.locator(`[data-testid="message-row"][data-index="${index}"]`);

const selectedFolder = (page: Page) =>
  page.locator('[role="treeitem"][aria-selected="true"]');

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

test('keeps the subject wider than the copies', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);

  const shared = rowBySubject(page, 'Shared message');
  expect((await boxOf(shared.getByTestId('row-locations'))).width).toBe(1);
  const copies = shared.getByTestId('row-locations-short');
  await expect(copies).toHaveText('×2');
  const subject = await boxOf(shared.getByTestId('row-subject'));
  expect(subject.width).toBeGreaterThan((await boxOf(copies)).width);
  await expect(shared).toHaveAccessibleName(/ Shared message 2 copies \d/);
});

test('keeps Relevance clear of the date heading', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);
  const relevance = page.getByTestId('sort-relevance');
  const byDate = page.getByTestId('sort-date');
  const bySubject = page.getByTestId('sort-subject');
  const expectRelevanceBeforeDate = async () => {
    const [relevanceBox, dateBox] = await Promise.all([
      boxOf(relevance),
      boxOf(byDate),
    ]);
    expect(relevanceBox.x + relevanceBox.width).toBeLessThanOrEqual(dateBox.x);
  };

  await page.getByTestId('search-input').fill('Stromrechnung');
  await expect(relevance).toHaveAttribute('aria-pressed', 'true');
  await byDate.click();
  await expect(byDate).toHaveAttribute('data-direction', 'newest');
  await expectRelevanceBeforeDate();

  await bySubject.click();
  await expect(bySubject).toHaveAccessibleName('Subject, sort Z to A');
  await expect(byDate).toHaveAttribute('data-direction', 'none');
  await expectRelevanceBeforeDate();
});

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

test('returns to the empty list when a search clears the open message', async ({
  page,
  appUrl,
}) => {
  await page.clock.install({ time: new Date('2020-03-13T12:00:00Z') });
  await openReaderCases(page, appUrl);
  const reader = page.getByTestId('reader-pane');
  await page.clock.pauseAt(new Date('2020-03-14T00:00:00Z'));
  await page.getByTestId('search-input').focus();
  await page.keyboard.type('zzzz');
  // Timers are held, so the search runs only once the message screen shows.
  await rowBySubject(page, 'Plain text note').click();
  await expect(reader).toBeFocused();
  await page.clock.resume();

  await expect(page.getByTestId('message-count')).toHaveText('No messages');
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect(reader).toBeHidden();
  await expect(page.getByRole('group', { name: 'Messages' })).toBeFocused();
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
  let downloads = 0;
  page.on('download', () => downloads++);

  await page.mouse.dblclick(link.x + link.width / 2, (top + bottom) / 2);
  await expect(page.getByTestId('reader-pane')).toBeVisible();
  await expect(page.getByTestId('header-subject')).toHaveText(
    'Plain text note',
  );
  // Downloads arrive in order, so once this one is in, any the double-click started would be too.
  const ownDownload = page.waitForEvent('download');
  await page.getByTestId('download-eml').click();
  await ownDownload;
  expect(downloads).toBe(1);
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

/** Scrolls the list away from the top, then goes back to the folders. */
async function leaveScrolledList(page: Page) {
  await page.getByTestId('message-list').evaluate((list) => {
    list.scrollTop = 6000;
  });
  await expect(row(page, 0)).not.toBeInViewport();
  await back(page, 'Folders').click();
  await expect(page.getByTestId('folders-pane')).toBeVisible();
}

/** Selects the last row, which scrolls the list to its end, then goes back to the folders. */
async function leaveListAtLastRow(page: Page) {
  await page.getByTestId('message-list').focus();
  await page.keyboard.press('End');
  await expect(row(page, 1203)).toHaveAttribute('aria-selected', 'true');
  await back(page, 'Folders').click();
  await expect(page.getByTestId('folders-pane')).toBeVisible();
}

/** Moves from the selected folder, the root, to Bulk, past Mail and Local Folders. */
async function focusBulkByKeyboard(page: Page) {
  await expect(selectedFolder(page)).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(folderItem(page, 'Bulk')).toBeFocused();
}

test('lists a folder picked on the folders screen from the top', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  await leaveScrolledList(page);

  await folderRow(page, 'Bulk').click();
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect(page.getByTestId('message-count')).toHaveText('1200 messages');
  await expect(row(page, 0)).toBeInViewport();
});

test('lists a folder picked by keyboard on the folders screen from the top', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  await leaveScrolledList(page);

  await focusBulkByKeyboard(page);
  // A folder chosen by keyboard lists after a delay; here it lists while the list is still hidden.
  await expect(page.getByTestId('message-count')).toHaveText('1200 messages');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect(row(page, 0)).toBeInViewport();
});

test('lists a folder picked after reading the last message from the top', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  await leaveListAtLastRow(page);

  await folderRow(page, 'Bulk').click();
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect(page.getByTestId('message-count')).toHaveText('1200 messages');
  await expect(row(page, 0)).toBeInViewport();
});

test('lists a folder picked by keyboard after reading the last message from the top', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  await leaveListAtLastRow(page);

  await focusBulkByKeyboard(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('list-pane')).toBeVisible();
  await expect(page.getByTestId('message-count')).toHaveText('1200 messages');
  await expect(row(page, 0)).toBeInViewport();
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

test('keeps the results and every search option in reach on a short screen', async ({
  page,
  appUrl,
}) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await openReaderCases(page, appUrl);
  await page.getByTestId('search-input').fill('-in:nowhere');
  await expect(page.getByTestId('search-warning')).toHaveText(
    'No such folder: nowhere',
  );
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');

  await page.getByTestId('advanced-search-toggle').click();
  const options = page.getByTestId('advanced-search');
  await expect(page.getByTestId('adv-from')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    450,
  );
  await expect(row(page, 0)).toBeInViewport({ ratio: 1 });
  await expect(row(page, 1)).toBeInViewport({ ratio: 1 });
  const search = page.getByTestId('adv-search');
  await expect(search).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('adv-clear')).toBeInViewport({ ratio: 1 });

  for (let presses = 0; presses < 30; presses++) {
    if (await search.evaluate((button) => button === document.activeElement))
      break;
    await page.keyboard.press('Tab');
  }
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport({ ratio: 1 });

  await options.evaluate((panel) => panel.scrollTo(0, 0));
  const query = page.getByTestId('adv-query');
  await expect(query).not.toBeInViewport();
  const box = await boxOf(options);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 1000);
  await expect(query).toBeInViewport({ ratio: 1 });
  await expect(row(page, 1)).toBeInViewport({ ratio: 1 });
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

test('wraps a long folder name in the indexing status', async ({
  page,
  appUrl,
}) => {
  type WidthRecorder = Window & { __widthsWhileNamed?: number[] };
  // The status shows the name only while indexing, so each change records the width at once.
  await page.addInitScript((name) => {
    const recorder = window as WidthRecorder;
    recorder.__widthsWhileNamed = [];
    new MutationObserver(() => {
      const progress = document.querySelector('[data-testid="index-progress"]');
      if (progress?.textContent?.includes(name)) {
        recorder.__widthsWhileNamed?.push(document.documentElement.scrollWidth);
      }
    }).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, UNBROKEN_FOLDER_NAME);
  await page.goto(appUrl);
  await openViaInput(
    page,
    writeLargeMailboxArchive(
      mkdtempSync(join(tempDir, 'unbroken-')),
      UNBROKEN_FOLDER_NAME,
      1000,
    ),
  );
  await waitForIndex(page);

  const widths = await page.evaluate(
    () => (window as WidthRecorder).__widthsWhileNamed,
  );
  expect(new Set(widths)).toEqual(new Set([390]));
});

for (const { width, height } of [
  { width: 390, height: 844 },
  { width: 720, height: 450 },
]) {
  test(`fits index details in a ${width} by ${height} px window`, async ({
    page,
    appUrl,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeMailboxArchive(
        mkdtempSync(join(tempDir, 'details-')),
        UNBROKEN_FOLDER_NAME,
        3,
      ),
    );
    await waitForIndex(page);

    const dialog = await openIndexDetails(page);
    await expect(dialog.getByTestId('index-folder-messages')).toHaveText('3');
    expect(await pageWidth(page)).toBe(width);
    await expectNoSidewaysScroll(dialog);
    await expectNoSidewaysScroll(
      dialog.getByRole('region', { name: 'Indexed folders' }),
    );
  });
}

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

test.describe('by keyboard', () => {
  test('shows the row read with j when going back to the list', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await page.getByTestId('message-list').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('reader-pane')).toBeFocused();

    // The hidden list renders no rows, so the selection is checked once it is back.
    for (let i = 0; i < 40; i++) await page.keyboard.press('j');
    await page.keyboard.press('Escape');

    await expect(page.getByTestId('list-pane')).toBeVisible();
    await expect(page.getByTestId('message-list')).toBeFocused();
    await expect(row(page, 40)).toHaveAttribute('aria-selected', 'true');
    await expect(row(page, 40)).toBeInViewport();
  });

  test('opens a folder and a message with Enter and returns with Escape and u', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    const folders = page.getByTestId('folders-pane');
    const listPane = page.getByTestId('list-pane');
    const list = page.getByTestId('message-list');
    const reader = page.getByTestId('reader-pane');

    await back(page, 'Folders').click();
    await expect(selectedFolder(page)).toBeFocused();
    // Mail and Local Folders hold no messages of their own.
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await expect(folderItem(page, 'Bulk')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(listPane).toBeVisible();
    await expect(page.getByTestId('message-count')).toHaveText('1200 messages');
    await expect(list).toBeFocused();
    await expect(folders).toBeHidden();

    await page.keyboard.press('ArrowDown');
    await expect(row(page, 0)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(reader).toBeVisible();
    await expect(reader).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(listPane).toBeVisible();
    await expect(list).toBeFocused();

    await page.keyboard.press('o');
    await expect(reader).toBeVisible();
    await expect(reader).toBeFocused();
    await page.keyboard.press('u');
    await expect(listPane).toBeVisible();
    await expect(list).toBeFocused();
  });

  test('stays on the list when Enter finds no message', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await page.getByTestId('message-list').focus();
    await page.keyboard.press('Enter');

    await expect(page.getByTestId('list-pane')).toBeVisible();
    await expect(page.getByTestId('reader-pane')).toBeHidden();
    await expect(page.getByTestId('message-list')).toBeFocused();
  });

  test('moves to the search with / from any screen', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    const listPane = page.getByTestId('list-pane');
    const search = page.getByTestId('search-input');

    await rowBySubject(page, 'Plain text note').click();
    await expect(page.getByTestId('reader-pane')).toBeFocused();
    await page.keyboard.press('/');
    await expect(listPane).toBeVisible();
    await expect(search).toBeFocused();

    await back(page, 'Folders').click();
    await expect(selectedFolder(page)).toBeFocused();
    await page.keyboard.press('Control+k');
    await expect(listPane).toBeVisible();
    await expect(search).toBeFocused();
  });

  test('shows the pane that has focus when the window narrows', async ({
    page,
    appUrl,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openReaderCases(page, appUrl);
    const reader = page.getByTestId('reader-pane');

    await selectedFolder(page).focus();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('folders-pane')).toBeVisible();
    await expect(selectedFolder(page)).toBeFocused();

    await page.setViewportSize({ width: 1600, height: 900 });
    await rowBySubject(page, 'Plain text note').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );
    await reader.focus();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(reader).toBeVisible();
    await expect(reader).toBeFocused();

    await page.setViewportSize({ width: 1600, height: 900 });
    // Focusing the list before the wide layout shows it would leave focus on the reader.
    await expect(page.getByTestId('list-pane')).toBeVisible();
    await page.getByTestId('message-list').focus();
    await expect(page.getByTestId('message-list')).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('list-pane')).toBeVisible();
    await expect(reader).toBeHidden();
  });

  test('shows an open message when the window narrows', async ({
    page,
    appUrl,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openReaderCases(page, appUrl);

    await rowBySubject(page, 'Plain text note').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );
    // The name is not focusable, so the click moves focus from the list to the page body.
    await page.getByTestId('archive-name').click();
    await page.setViewportSize({ width: 390, height: 844 });

    await expect(page.getByTestId('reader-pane')).toBeVisible();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );
    await expect(back(page, 'Messages')).toBeVisible();
  });

  test('keeps a dialog open and returns focus to a shown pane when the window narrows', async ({
    page,
    appUrl,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openReaderCases(page, appUrl);
    const shortcuts = page.getByTestId('shortcuts-dialog');

    await rowBySubject(page, 'Plain text note').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );
    await expect(page.getByTestId('message-list')).toBeFocused();
    await page.keyboard.press('?');
    await expect(shortcuts).toHaveJSProperty('open', true);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(shortcuts).toHaveJSProperty('open', true);
    expect(await pageWidth(page)).toBe(390);

    await page.keyboard.press('Escape');
    await expect(shortcuts).toHaveJSProperty('open', false);
    await expect(page.getByTestId('list-pane')).toBeVisible();
    await expect(page.getByTestId('message-list')).toBeFocused();
  });
});
