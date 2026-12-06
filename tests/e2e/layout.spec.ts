import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  openReaderCases,
  openViaInput,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import type { EngineSupport } from './helpers/engineSupport';
import { expect, test } from './helpers/fixtures';
import {
  NFD_ROOT_NAME,
  writeNfdNamedArchive,
} from './helpers/generatedArchives';
import { rowBySubject } from './helpers/messageList';
import { boxOf } from './helpers/boxes';
import { dragBy, storedLayout } from './helpers/paneLayout';
import { control } from './helpers/controls';

test.use({ viewport: { width: 1600, height: 900 } });

test('shows three panes under the top bar and a status bar at the bottom', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);

  const folders = await boxOf(
    page.getByTestId('folders-pane'),
    'the folders pane',
  );
  const list = await boxOf(page.getByTestId('list-pane'), 'the list pane');
  const reader = await boxOf(
    page.getByTestId('reader-pane'),
    'the reader pane',
  );
  expect(folders.width).toBe(240);
  expect(list.width).toBe(520);
  expect(folders.x + folders.width).toBeLessThanOrEqual(list.x);
  expect(list.x + list.width).toBeLessThanOrEqual(reader.x);

  const status = page.getByTestId('status-bar');
  const statusBox = await boxOf(status, 'the status bar');
  expect(statusBox.y + statusBox.height).toBe(900);
  await expect(status.getByTestId('scan-summary')).toBeVisible();
  await expect(status.getByTestId('storage-mode')).toBeVisible();

  const topBar = await boxOf(
    page.getByTestId('archive-name'),
    'the archive name',
  );
  expect(topBar.y + topBar.height).toBeLessThanOrEqual(folders.y);
});

test('resizes the folder pane by dragging and remembers it', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const splitter = page.getByTestId('splitter-folders');

  await dragBy(page, splitter, 100);

  expect(
    (await boxOf(page.getByTestId('folders-pane'), 'the folders pane')).width,
  ).toBe(340);
  await expect(splitter).toHaveAttribute('aria-valuenow', '340');
  expect((await storedLayout(page)).foldersWidth).toBe(340);

  await control(page, 'closeArchive').click();
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await expect(page.getByTestId('folders-pane')).toBeVisible();
  expect(
    (await boxOf(page.getByTestId('folders-pane'), 'the folders pane')).width,
  ).toBe(340);
});

test('resizes with the keyboard', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);
  const splitter = page.getByTestId('splitter-folders');
  const folders = page.getByTestId('folders-pane');

  await splitter.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect((await boxOf(folders, 'the folders pane')).width).toBe(272);
  expect((await storedLayout(page)).foldersWidth).toBe(272);
  await page.keyboard.press('Home');
  expect((await boxOf(folders, 'the folders pane')).width).toBe(160);
  expect((await storedLayout(page)).foldersWidth).toBe(160);
  await page.keyboard.press('End');
  expect((await boxOf(folders, 'the folders pane')).width).toBe(480);
  expect((await storedLayout(page)).foldersWidth).toBe(480);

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
  expect(
    (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
  ).toBe(988);
  expect(
    (await boxOf(page.getByTestId('reader-pane'), 'the reader pane')).width,
  ).toBe(360);
  await expect(splitter).toHaveAttribute('aria-valuenow', '988');
  await page.keyboard.press('Home');
  expect(
    (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
  ).toBe(320);
  await page.keyboard.press('Enter');
  expect(
    (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
  ).toBe(320);
});

test('collapses and restores panes', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);
  const folders = page.getByTestId('folders-pane');
  const splitter = page.getByTestId('splitter-folders');
  const toggleFolders = control(page, 'toggleFolders');

  await expect(toggleFolders).toHaveAttribute('aria-pressed', 'true');
  await splitter.focus();
  await page.keyboard.press('Enter');
  await expect(folders).toBeHidden();
  await expect(toggleFolders).toHaveAttribute('aria-pressed', 'false');
  await expect(splitter).toHaveAttribute('aria-valuenow', '0');
  expect((await storedLayout(page)).foldersCollapsed).toBe(true);
  await page.keyboard.press('Enter');
  await expect(folders).toBeVisible();
  expect((await boxOf(folders, 'the folders pane')).width).toBe(240);
  expect(await storedLayout(page)).toMatchObject({
    foldersCollapsed: false,
    foldersWidth: 240,
  });

  const reader = page.getByTestId('reader-pane');
  await control(page, 'toggleReader').click();
  await expect(reader).toBeHidden();
  await expect(control(page, 'toggleReader')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(
    (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
  ).toBe(1348);
  expect((await storedLayout(page)).readerCollapsed).toBe(true);
  await control(page, 'toggleReader').click();
  await expect(reader).toBeVisible();
  expect(
    (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
  ).toBe(520);
  expect((await storedLayout(page)).readerCollapsed).toBe(false);
});

async function blockStorage(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
  });
}

function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      problems.push(message.text());
    }
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

// The worker's sample read tells it whether to relay Blob reads; WebKit logs the refused read from file://.
function engineProblems(support: EngineSupport): unknown[] {
  return support.workerReadsBlobs
    ? []
    : [expect.stringMatching(/^Cannot load blob:null\/[0-9a-f-]+\.$/)];
}

test('still resizes when storage is unavailable', async ({
  page,
  appUrl,
  support,
}) => {
  const problems = collectProblems(page);
  await blockStorage(page);

  await openReaderCases(page, appUrl);
  await dragBy(page, page.getByTestId('splitter-folders'), 50);

  expect(
    (await boxOf(page.getByTestId('folders-pane'), 'the folders pane')).width,
  ).toBe(290);
  expect(problems).toEqual(engineProblems(support));
});

test('uses the default layout when storage is unavailable', async ({
  page,
  appUrl,
  support,
}) => {
  const problems = collectProblems(page);
  await blockStorage(page);

  await openReaderCases(page, appUrl);

  expect(
    (await boxOf(page.getByTestId('folders-pane'), 'the folders pane')).width,
  ).toBe(240);
  expect(
    (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
  ).toBe(520);
  expect(problems).toEqual(engineProblems(support));
});

for (const [name, stored] of [
  ['not json', 'not json'],
  ['wrong types', '{"foldersWidth":"wide","listWidth":520}'],
]) {
  test(`uses the default layout for a stored layout with ${name}`, async ({
    page,
    appUrl,
    support,
  }) => {
    const problems = collectProblems(page);
    await page.addInitScript((value) => {
      localStorage.setItem('exhumail:layout', value);
    }, stored);

    await openReaderCases(page, appUrl);

    expect(
      (await boxOf(page.getByTestId('folders-pane'), 'the folders pane')).width,
    ).toBe(240);
    expect(
      (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
    ).toBe(520);
    expect(problems).toEqual(engineProblems(support));
  });
}

test('keeps the folder width while the pane is collapsed', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const folders = page.getByTestId('folders-pane');
  const splitter = page.getByTestId('splitter-folders');

  await dragBy(page, splitter, 60);
  expect((await boxOf(folders, 'the folders pane')).width).toBe(300);
  await splitter.focus();
  await page.keyboard.press('Enter');
  await expect(folders).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  await dragBy(page, splitter, 80);
  await expect(splitter).toHaveAttribute('aria-valuenow', '0');
  await splitter.focus();
  await page.keyboard.press('Enter');

  await expect(folders).toBeVisible();
  expect((await boxOf(folders, 'the folders pane')).width).toBe(300);
  expect((await storedLayout(page)).foldersWidth).toBe(300);
});

test('hides the list splitter while the reading pane is collapsed', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const splitter = page.getByTestId('splitter-list');

  await control(page, 'toggleReader').click();
  await expect(splitter).toBeHidden();
  await expect(page.getByRole('separator')).toHaveCount(1);
  await control(page, 'toggleReader').click();
  await expect(splitter).toBeVisible();
});

test('keeps every pane on screen in a narrower window', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);

  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(page.getByTestId('folders-pane')).toHaveJSProperty(
    'offsetWidth',
    240,
  );
  expect(
    (await boxOf(page.getByTestId('list-pane'), 'the list pane')).width,
  ).toBe(388);
  const reader = await boxOf(
    page.getByTestId('reader-pane'),
    'the reader pane',
  );
  expect(reader.width).toBe(360);
  expect(reader.x + reader.width).toBe(1000);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    1000,
  );
});

test('shows one pane at a time below 1000 px', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl);

  await page.setViewportSize({ width: 999, height: 900 });
  await expect(page.getByTestId('folders-pane')).toBeHidden();
  await expect(page.getByTestId('reader-pane')).toBeHidden();
  const list = await boxOf(page.getByTestId('list-pane'), 'the list pane');
  expect(list.x).toBe(0);
  expect(list.width).toBe(999);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    999,
  );
  const status = await boxOf(page.getByTestId('status-bar'), 'the status bar');
  expect(status.x + status.width).toBe(999);
});

test('saves a dragged width when the pointer is released', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  const box = await boxOf(
    page.getByTestId('splitter-folders'),
    'the splitter folders',
  );
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const selection = () =>
    page.evaluate(() => {
      const style = getComputedStyle(document.body);
      return style.userSelect || style.webkitUserSelect;
    });

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y, { steps: 5 });
  expect(await selection()).toBe('none');
  expect(
    await page.evaluate(() => localStorage.getItem('exhumail:layout')),
  ).toBe(null);
  await page.mouse.up();

  expect((await storedLayout(page)).foldersWidth).toBe(340);
  expect(await selection()).not.toBe('none');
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

test('shows the app name before an NFC archive name', async ({
  page,
  appUrl,
  tempDir,
}) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, writeNfdNamedArchive(tempDir));
  await expect(page.getByTestId('folders-pane')).toBeVisible();

  const appName = page.getByTestId('app-name');
  const archiveName = page.getByTestId('archive-name');
  await expect(appName).toHaveText('Exhumail');
  const archiveText = await archiveName.textContent();
  expect(archiveText).toBe(NFD_ROOT_NAME.normalize('NFC'));
  expect(archiveText).not.toBe(NFD_ROOT_NAME);
  const [appBox, archiveBox] = [
    await boxOf(appName, 'the app name'),
    await boxOf(archiveName, 'the archive name'),
  ];
  expect(appBox.x + appBox.width).toBeLessThanOrEqual(archiveBox.x);
  expect(await readViolations()).toEqual([]);
});

test('shows the logo left of the app name', async ({ page, appUrl }) => {
  const readViolations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);

  const logo = page.getByTestId('app-logo');
  await expect(logo).toHaveAttribute('alt', '');
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  const [logoBox, nameBox] = [
    await boxOf(logo, 'the app logo'),
    await boxOf(page.getByTestId('app-name'), 'the app name'),
  ];
  expect(logoBox.x + logoBox.width).toBeLessThanOrEqual(nameBox.x);
  expect(logoBox.height).toBeGreaterThan(8);
  expect(logoBox.height).toBeLessThanOrEqual(nameBox.height + 8);
  expect(await readViolations()).toEqual([]);
});

test.describe('message list columns', () => {
  for (const [width, share] of [
    [1440, 0.4],
    [1024, 0.35],
  ] as const) {
    test(`gives the subject the free width at ${width} px`, async ({
      page,
      appUrl,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openReaderCases(page, appUrl);
      const row = rowBySubject(page, 'Plain text note');
      await expect(row).toBeVisible();
      const box = await boxOf(row, 'the row');
      const sender = await boxOf(
        row.getByTestId('row-sender'),
        'the row sender',
      );
      const subject = await boxOf(
        row.getByTestId('row-subject'),
        'the row subject',
      );
      const date = await boxOf(row.getByTestId('row-date'), 'the row date');

      expect(subject.width).toBeGreaterThan(sender.width);
      expect(subject.width).toBeGreaterThan(date.width);
      expect(subject.width).toBeGreaterThanOrEqual(box.width * share);
      // A row without markers keeps no room free for them.
      expect(date.x - (subject.x + subject.width)).toBeLessThanOrEqual(8);
    });
  }

  test('gives the subject the free width beside the copies at 1024 px', async ({
    page,
    appUrl,
  }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openReaderCases(page, appUrl);
    const row = rowBySubject(page, 'Shared message');
    await expect(row).toBeVisible();
    const box = await boxOf(row, 'the row');
    const sender = await boxOf(row.getByTestId('row-sender'), 'the row sender');
    const subject = await boxOf(
      row.getByTestId('row-subject'),
      'the row subject',
    );
    const subjectCell = await boxOf(
      row.getByTestId('row-subject-cell'),
      'the row subject cell',
    );
    const date = await boxOf(row.getByTestId('row-date'), 'the row date');

    expect(subject.width).toBeGreaterThan(sender.width);
    expect(subject.width).toBeGreaterThan(date.width);
    expect(subjectCell.width).toBeGreaterThanOrEqual(box.width * 0.35);
    await expect(row.getByTestId('row-locations-short')).toHaveText('×2');
    await expect(row).toHaveAccessibleName(/ Shared message 2 copies \d/);
  });

  test('shows the markers at the end of the subject column', async ({
    page,
    appUrl,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openReaderCases(page, appUrl);
    for (const [subjectText, marker] of [
      ['HTML showcase', 'row-attachment'],
      ['Shared message', 'row-locations'],
    ] as const) {
      const row = rowBySubject(page, subjectText);
      const subject = await boxOf(
        row.getByTestId('row-subject'),
        'the row subject',
      );
      const mark = await boxOf(row.getByTestId(marker), marker);
      const date = await boxOf(row.getByTestId('row-date'), 'the row date');
      expect(mark.x).toBeGreaterThanOrEqual(subject.x + subject.width);
      expect(mark.x + mark.width).toBeLessThanOrEqual(date.x);
      expect(date.x - (mark.x + mark.width)).toBeLessThanOrEqual(8);
    }
    const header = await boxOf(
      control(page, 'sortDateOldestFirst'),
      'the sort date',
    );
    const firstDate = await boxOf(
      rowBySubject(page, 'Plain text note').getByTestId('row-date'),
      'the date of Plain text note',
    );
    expect(
      Math.abs(header.x + header.width - (firstDate.x + firstDate.width)),
    ).toBeLessThanOrEqual(1);
  });
});

test.describe('a collapsed reading pane', () => {
  async function collapseReader(page: Page) {
    await control(page, 'toggleReader').click();
    await expect(page.getByTestId('reader-pane')).toBeHidden();
  }

  test('opens for a message read with Enter', async ({ page, appUrl }) => {
    await openReaderCases(page, appUrl);
    const reader = page.getByTestId('reader-pane');
    await collapseReader(page);

    await rowBySubject(page, 'Plain text note').click();
    await page.keyboard.press('Enter');

    await expect(reader).toBeVisible();
    await expect(reader).toBeFocused();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );
    await expect(control(page, 'toggleReader')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect((await storedLayout(page)).readerCollapsed).toBe(false);

    await page.reload();
    await openViaInput(page, FIXTURE_DIRS.readerCases);
    await expect(page.getByTestId('folders-pane')).toBeVisible();
    await expect(reader).toBeVisible();
  });

  test('opens for a message double-clicked', async ({ page, appUrl }) => {
    await openReaderCases(page, appUrl);
    const reader = page.getByTestId('reader-pane');
    await collapseReader(page);

    await rowBySubject(page, 'Plain text note').dblclick();

    await expect(reader).toBeVisible();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );
    await expect(page.getByTestId('message-list')).toBeFocused();
    expect((await storedLayout(page)).readerCollapsed).toBe(false);
  });

  test('selects no row text on a double-click', async ({ page, appUrl }) => {
    await openReaderCases(page, appUrl);
    await collapseReader(page);
    const subject = rowBySubject(page, 'Plain text note').getByTestId(
      'row-subject',
    );

    const box = await boxOf(subject, 'the row subject');
    await subject.dblclick({ position: { x: 8, y: box.height / 2 } });

    await expect(page.getByTestId('reader-pane')).toBeVisible();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      '',
    );
  });

  test('selects without opening on a single click', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    const reader = page.getByTestId('reader-pane');
    await collapseReader(page);

    const row = rowBySubject(page, 'Plain text note');
    await row.click();

    await expect(row).toHaveAttribute('aria-selected', 'true');
    await expect(reader).toBeHidden();
    expect((await storedLayout(page)).readerCollapsed).toBe(true);
  });
});
