import type { Locator, Page } from '@playwright/test';
import type { PaneLayout } from '../../src/ui/layout/paneLayout';
import { FIXTURE_DIRS, openViaInput } from './archiveFixtures';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';

skipFileOriginOutsideChromium();

test.use({ viewport: { width: 1600, height: 900 } });

async function openReaderCases(page: Page, appUrl: string) {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await expect(page.getByTestId('folders-pane')).toBeVisible();
}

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

test('shows three panes under the top bar and a status bar at the bottom', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);

  const folders = await boxOf(page.getByTestId('folders-pane'));
  const list = await boxOf(page.getByTestId('list-pane'));
  const reader = await boxOf(page.getByTestId('reader-pane'));
  expect(folders.width).toBe(240);
  expect(list.width).toBe(520);
  expect(folders.x + folders.width).toBeLessThanOrEqual(list.x);
  expect(list.x + list.width).toBeLessThanOrEqual(reader.x);

  const status = page.getByTestId('status-bar');
  const statusBox = await boxOf(status);
  expect(statusBox.y + statusBox.height).toBe(900);
  await expect(status.getByTestId('scan-summary')).toBeVisible();
  await expect(status.getByTestId('storage-mode')).toBeVisible();

  const topBar = await boxOf(page.getByTestId('archive-name'));
  expect(topBar.y + topBar.height).toBeLessThanOrEqual(folders.y);
});

test('resizes the folder pane by dragging and remembers it', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const splitter = page.getByTestId('splitter-folders');

  await dragBy(page, splitter, 100);

  expect((await boxOf(page.getByTestId('folders-pane'))).width).toBe(340);
  await expect(splitter).toHaveAttribute('aria-valuenow', '340');
  expect((await storedLayout(page)).foldersWidth).toBe(340);

  await page.getByTestId('close-archive').click();
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await expect(page.getByTestId('folders-pane')).toBeVisible();
  expect((await boxOf(page.getByTestId('folders-pane'))).width).toBe(340);
});

test('resizes with the keyboard', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);
  const splitter = page.getByTestId('splitter-folders');
  const folders = page.getByTestId('folders-pane');

  await splitter.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect((await boxOf(folders)).width).toBe(272);
  await page.keyboard.press('Home');
  expect((await boxOf(folders)).width).toBe(160);
  await page.keyboard.press('End');
  expect((await boxOf(folders)).width).toBe(480);

  await expect(splitter).toHaveAttribute('aria-valuemin', '160');
  await expect(splitter).toHaveAttribute('aria-valuemax', '480');
  await expect(splitter).toHaveAttribute('aria-orientation', 'vertical');
  await expect(splitter).toHaveAttribute('aria-controls', 'pane-folders');
  await expect(folders).toHaveAttribute('id', 'pane-folders');
});

test('keeps room for the reading pane when resizing the list', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const splitter = page.getByTestId('splitter-list');

  await splitter.focus();
  await page.keyboard.press('End');
  expect((await boxOf(page.getByTestId('list-pane'))).width).toBe(988);
  expect((await boxOf(page.getByTestId('reader-pane'))).width).toBe(360);
  await expect(splitter).toHaveAttribute('aria-valuenow', '988');
  await page.keyboard.press('Home');
  expect((await boxOf(page.getByTestId('list-pane'))).width).toBe(320);
  await page.keyboard.press('Enter');
  expect((await boxOf(page.getByTestId('list-pane'))).width).toBe(320);
});

test('collapses and restores panes', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);
  const folders = page.getByTestId('folders-pane');
  const splitter = page.getByTestId('splitter-folders');
  const toggleFolders = page.getByTestId('toggle-folders');

  await expect(toggleFolders).toHaveAttribute('aria-pressed', 'true');
  await splitter.focus();
  await page.keyboard.press('Enter');
  await expect(folders).toBeHidden();
  await expect(toggleFolders).toHaveAttribute('aria-pressed', 'false');
  await expect(splitter).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('Enter');
  await expect(folders).toBeVisible();
  expect((await boxOf(folders)).width).toBe(240);

  const reader = page.getByTestId('reader-pane');
  await page.getByTestId('toggle-reader').click();
  await expect(reader).toBeHidden();
  await expect(page.getByTestId('toggle-reader')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect((await boxOf(page.getByTestId('list-pane'))).width).toBe(1348);
  await page.getByTestId('toggle-reader').click();
  await expect(reader).toBeVisible();
  expect((await boxOf(page.getByTestId('list-pane'))).width).toBe(520);
});

test('still resizes when storage is unavailable', async ({ page, appUrl }) => {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      problems.push(message.text());
    }
  });
  page.on('pageerror', (error) => problems.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
  });

  await openReaderCases(page, appUrl);
  await dragBy(page, page.getByTestId('splitter-folders'), 50);

  expect((await boxOf(page.getByTestId('folders-pane'))).width).toBe(290);
  expect(problems).toEqual([]);
});

test('uses the default layout when storage is unavailable', async ({
  page,
  appUrl,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
  });

  await openReaderCases(page, appUrl);

  expect((await boxOf(page.getByTestId('folders-pane'))).width).toBe(240);
  expect((await boxOf(page.getByTestId('list-pane'))).width).toBe(520);
});

test('shows the start screen footer only without an archive', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await expect(page.getByTestId('storage-mode')).toBeVisible();
  await expect(page.getByTestId('status-bar')).toHaveCount(0);

  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await expect(page.getByTestId('status-bar')).toBeVisible();
  await expect(page.getByTestId('storage-mode')).toHaveCount(1);
  await expect(
    page.getByTestId('status-bar').getByTestId('storage-mode'),
  ).toBeVisible();
});
