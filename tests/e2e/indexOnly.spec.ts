import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
  waitForIndex,
} from './helpers/archiveFixtures';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import {
  READER_EDGE_SUBJECTS,
  writeLargeArchive,
  writeReaderEdgeArchive,
  writeSameNamedFolders,
} from './helpers/generatedArchives';
import {
  copyFixtureToOpfs,
  setPickerTarget,
  stubDirectoryPicker,
} from './helpers/opfsFolder';
import {
  archiveParam,
  keepsIndex,
  MISMATCH_QUESTION,
  openReaderCases,
  OTHER_MAILBOXES_QUESTION,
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

// Large enough for the cancel to land mid-run, small enough to finish in time when four workers index at once.
const PARTIAL_ARCHIVE_MESSAGES = 3000;

const INDEX_ONLY_COPY =
  'Lists messages from the index. Open the folder again to read them.';

const READER_POINTS_TO_BANNER =
  'Open the folder again from the bar above to read this message.';

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

test.describe('with a persistent index', () => {
  test.skip(({ browserName, origin }) => !keepsIndex({ browserName, origin }));

  test('lists messages from the index after a reload without the folder', async ({
    page,
    appUrl,
  }) => {
    const outline = await openReaderCases(page, appUrl);

    await page.goto(appUrl);
    await expect(page.getByTestId('remembered-archive')).toContainText(
      INDEX_ONLY_COPY,
    );
    await page.getByRole('button', { name: 'Reopen reader-cases' }).click();

    await expect(page.getByTestId('archive-name')).toHaveText('reader-cases');
    await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
    expect(await readFolderOutline(page)).toEqual(outline);
    expect(archiveParam(page)).toBe('reader-cases');
    await expect(page.getByTestId('index-progress')).toHaveCount(0);
    await expect(page.getByTestId('index-status')).toHaveCount(0);
    await expect(page.getByTestId('scan-summary')).toHaveCount(0);
  });

  test('asks for the folder again to read a message', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);

    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('reader-needs-folder')).toContainText(
      READER_POINTS_TO_BANNER,
    );
    await expect(page.getByTestId('reader-needs-folder')).toHaveAttribute(
      'data-message-id',
      (await rowBySubject(page, 'HTML showcase').getAttribute(
        'data-message-id',
      )) ?? '',
    );

    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.readerCases);
    await waitForIndex(page);
    await expect(page.getByTestId('scan-summary')).toBeVisible();
    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'HTML showcase',
    );
  });

  test('shows the indexed subject, sender and date of a message without its folder', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    const row = rowBySubject(page, 'Plain text note');
    await row.click();

    const headers = page.getByTestId('indexed-headers');
    await expect(headers.getByTestId('indexed-subject')).toHaveText(
      'Plain text note',
    );
    await expect(headers.getByTestId('indexed-from')).toHaveText(
      (await row.getByTestId('row-sender').textContent()) ?? '',
    );
    await expect(headers.getByTestId('indexed-date')).toHaveAttribute(
      'datetime',
      (await row.getByTestId('row-date').getAttribute('datetime')) ?? '',
    );
    await expect(page.getByTestId('reader-needs-folder')).toContainText(
      READER_POINTS_TO_BANNER,
    );
  });

  test('sets the direction of the indexed headers from their text', async ({
    page,
    appUrl,
  }) => {
    const parentDir = mkdtempSync(join(tmpdir(), 'exhumail-index-only-rtl-'));
    try {
      await page.goto(appUrl);
      await openViaInput(page, writeReaderEdgeArchive(parentDir));
      await waitForIndex(page);
      await page.goto(appUrl);
      await page
        .getByRole('button', { name: 'Reopen reader-edge-archive' })
        .click();
      const subject = page.getByTestId('indexed-subject');
      const from = page.getByTestId('indexed-from');

      await rowBySubject(page, READER_EDGE_SUBJECTS.rtl).click();
      await expect(subject).toHaveText(READER_EDGE_SUBJECTS.rtl);
      await expect(subject).toHaveCSS('direction', 'rtl');
      await expect(from).toHaveCSS('direction', 'rtl');

      await rowBySubject(page, READER_EDGE_SUBJECTS.links).click();
      await expect(subject).toHaveText(READER_EDGE_SUBJECTS.links);
      await expect(subject).toHaveCSS('direction', 'ltr');
      await expect(from).toHaveCSS('direction', 'ltr');
    } finally {
      rmSync(parentDir, { recursive: true, force: true });
    }
  });

  test('keeps the indexed headers beside the notice while moving to the next message', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'Plain text note').click();
    const subject = page.getByTestId('indexed-subject');
    await expect(subject).toHaveText('Plain text note');

    // Loading a message clears the reader; only a notice without its headers is the flicker.
    await page.evaluate(() => {
      const watch = window as unknown as { noticesWithoutHeaders: number };
      watch.noticesWithoutHeaders = 0;
      new MutationObserver(() => {
        const notice = document.querySelector(
          '[data-testid="reader-needs-folder"]',
        );
        const headers = document.querySelector(
          '[data-testid="indexed-headers"]',
        );
        if (notice && !headers) watch.noticesWithoutHeaders += 1;
      }).observe(document.body, { childList: true, subtree: true });
    });
    const selected = page
      .getByTestId('message-row')
      .and(page.locator('[aria-selected="true"]'));
    for (let move = 0; move < 3; move += 1) {
      const previousId = (await selected.getAttribute('data-message-id')) ?? '';
      await page.keyboard.press('ArrowDown');
      await expect(selected).not.toHaveAttribute('data-message-id', previousId);
      await expect(page.getByTestId('reader-needs-folder')).toHaveAttribute(
        'data-message-id',
        (await selected.getAttribute('data-message-id')) ?? '',
      );
      await expect(subject).toHaveText(
        (await selected.getByTestId('row-subject').textContent()) ?? '',
      );
    }

    expect(
      await page.evaluate(
        () =>
          (window as unknown as { noticesWithoutHeaders: number })
            .noticesWithoutHeaders,
      ),
    ).toBe(0);
  });

  test('offers one folder picker while a message is open', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();

    await expect(page.getByTestId('reader-needs-folder')).toContainText(
      READER_POINTS_TO_BANNER,
    );
    await expect(
      page.getByRole('button', { name: 'Open folder again' }),
    ).toHaveCount(1);
    await expect(
      page
        .getByTestId('index-only')
        .getByRole('button', { name: 'Open folder again' }),
    ).toBeVisible();
  });

  test('binds a folder with the same name without asking', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();

    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.readerCases);
    await waitForIndex(page);

    await expect(page.getByTestId('folder-mismatch-dialog')).toHaveJSProperty(
      'open',
      false,
    );
    expect(await readRecords(page)).toEqual([
      { id: 'reader-cases', rootName: 'reader-cases', hasHandle: false },
    ]);
  });

  test('asks before binding another folder and does nothing on cancel', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();

    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.thebat);
    const dialog = page.getByTestId('folder-mismatch-dialog');
    await expect(dialog).toHaveJSProperty('open', true);
    await expect(dialog).toContainText(MISMATCH_QUESTION);
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await expect(dialog).toHaveJSProperty('open', false);
    await expect(page.getByTestId('reader-needs-folder')).toBeVisible();
    await expect(page.getByTestId('scan-summary')).toHaveCount(0);
    await expect(page.getByTestId('index-status')).toHaveCount(0);
    expect(archiveParam(page)).toBe('reader-cases');
    expect(await readRecords(page)).toEqual([
      { id: 'reader-cases', rootName: 'reader-cases', hasHandle: false },
    ]);
  });

  test('binds another folder once accepted and keeps the display name', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();

    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.thebat);
    await page
      .getByTestId('folder-mismatch-dialog')
      .getByRole('button', { name: 'Use this folder' })
      .click();
    await waitForIndex(page);

    await expect(page.getByTestId('archive-name')).toHaveText('reader-cases');
    expect(archiveParam(page)).toBe('reader-cases');
    expect(await readRecords(page)).toEqual([
      { id: 'reader-cases', rootName: 'reader-cases', hasHandle: false },
    ]);
  });

  test('asks before binding a same-named folder with other mailboxes on reopen', async ({
    page,
    appUrl,
  }) => {
    const parentDir = mkdtempSync(join(tmpdir(), 'exhumail-same-name-'));
    try {
      const { first, second } = writeSameNamedFolders(parentDir);
      const dialog = page.getByTestId('folder-mismatch-dialog');
      await page.goto(appUrl);
      await openViaInput(page, first);
      await waitForIndex(page);
      const outline = await readFolderOutline(page);
      await page.goto(appUrl);
      await page.getByRole('button', { name: 'Reopen Mail' }).click();
      await rowBySubject(page, 'Keeper').click();

      await page.getByTestId('open-folder-again-input').setInputFiles(second);
      await expect(dialog).toHaveJSProperty('open', true);
      await expect(dialog).toContainText(OTHER_MAILBOXES_QUESTION);
      await dialog.getByRole('button', { name: 'Cancel' }).click();

      await expect(dialog).toHaveJSProperty('open', false);
      await expect(page.getByTestId('message-count')).toHaveText('1 message');
      expect(await readFolderOutline(page)).toEqual(outline);
      await expect(page.getByTestId('scan-summary')).toHaveCount(0);
      expect(archiveParam(page)).toBe('mail');
      expect(await readRecords(page)).toEqual([
        { id: 'mail', rootName: 'Mail', hasHandle: false },
      ]);

      await rowBySubject(page, 'Keeper').click();
      await page.getByTestId('open-folder-again-input').setInputFiles(first);
      await waitForIndex(page);
      await expect(dialog).toHaveJSProperty('open', false);
      expect(await readFolderOutline(page)).toEqual(outline);
      await rowBySubject(page, 'Keeper').click();
      await expect(page.getByTestId('header-subject')).toHaveText('Keeper');
    } finally {
      rmSync(parentDir, { recursive: true, force: true });
    }
  });

  test('offers the folder at the top of an archive opened from its index', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);

    const banner = page.getByTestId('index-only');
    await expect(banner).toContainText(
      'Messages are listed from the index. Open the folder again to read them.',
    );
    await expect(
      banner.getByRole('button', { name: 'Open folder again' }),
    ).toBeVisible();
    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.readerCases);
    await waitForIndex(page);
    await expect(page.getByTestId('index-only')).toHaveCount(0);
    await expect(page.getByTestId('scan-summary')).toBeVisible();
  });

  test('says so when the index is gone and indexes the folder again', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await rememberWithoutIndex(page, 'reader-cases');
    await page.goto(appUrl);
    await page.getByRole('button', { name: 'Reopen reader-cases' }).click();

    await expect(page.getByTestId('index-missing')).toContainText(
      'The index for this archive is gone. Open the folder to index it again.',
    );
    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.readerCases);
    await waitForIndex(page);

    await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
    await expect(page.getByTestId('index-missing')).toHaveCount(0);
  });

  test('shows the picker error until the next attempt', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await page.addInitScript(() => {
      (
        window as unknown as { showDirectoryPicker: unknown }
      ).showDirectoryPicker = () =>
        Promise.reject(new DOMException('denied', 'SecurityError'));
    });
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();
    await page.getByTestId('open-folder-again').click();
    const error = page.getByTestId('open-folder-again-error');
    await expect(error).toContainText('denied');
    expect(
      await error.evaluate(
        (element) => element.parentElement?.closest('p') === null,
      ),
    ).toBe(true);

    await page.evaluate(() => {
      (
        window as unknown as { showDirectoryPicker: unknown }
      ).showDirectoryPicker = () =>
        Promise.reject(new DOMException('canceled', 'AbortError'));
    });
    await page.getByTestId('open-folder-again').click();

    await expect(page.getByTestId('open-folder-again-error')).toHaveCount(0);
  });
});

test.describe('after canceled indexing', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('lists the partial index and offers to finish it', async ({
    page,
    appUrl,
  }) => {
    test.setTimeout(180_000);
    const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-index-only-'));
    try {
      const archiveDir = writeLargeArchive(tempDir, PARTIAL_ARCHIVE_MESSAGES);
      await page.goto(appUrl);
      await openViaInput(page, archiveDir);
      // The cancel lands at a progress point the run has reached, with most of the archive still to go.
      await expect(page.getByTestId('index-progress')).toContainText(
        /, [1-9]\d* messages?,/,
      );
      await page.getByTestId('cancel-index').click();
      await expect(page.getByTestId('index-status')).toHaveText(
        'Indexing canceled.',
      );

      await page.goto(appUrl);
      await page
        .getByTestId('remembered-archive')
        .getByRole('button', { name: /^Reopen / })
        .click();

      await expect(page.getByTestId('message-count')).toHaveText(
        /^[1-9]\d* messages?$/,
      );
      await expect(page.getByTestId('message-count')).not.toHaveText(
        `${PARTIAL_ARCHIVE_MESSAGES} messages`,
      );
      await expect(page.getByTestId('index-incomplete')).toContainText(
        'Indexing was not finished. Open the folder again to finish indexing.',
      );
      await page
        .getByTestId('open-folder-again-input')
        .setInputFiles(archiveDir);
      await expect(page.getByTestId('index-status')).toHaveText(
        'Index complete.',
        { timeout: 120_000 },
      );
      await expect(page.getByTestId('message-count')).toHaveText(
        `${PARTIAL_ARCHIVE_MESSAGES} messages`,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

test.describe('with the directory picker', () => {
  // OPFS handles stand in for the native picker, which only Chromium over http can stub here.
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('opens the folder through the picker and reads the message', async ({
    page,
    appUrl,
  }) => {
    await stubDirectoryPicker(page);
    await openReaderCases(page, appUrl);
    await copyFixtureToOpfs(page, FIXTURE_DIRS.readerCases);
    await reopenFromIndex(page, appUrl);
    await setPickerTarget(page, 'reader-cases');

    await rowBySubject(page, 'HTML showcase').click();
    await page.getByTestId('open-folder-again').click();

    await waitForIndex(page);
    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'HTML showcase',
    );
  });
});

async function bindTheBatToReaderCases(page: Page, appUrl: string) {
  await stubDirectoryPicker(page);
  await openReaderCases(page, appUrl);
  await copyFixtureToOpfs(page, FIXTURE_DIRS.thebat);
  await reopenFromIndex(page, appUrl);
  await setPickerTarget(page, 'thebat-mail');
  await rowBySubject(page, 'HTML showcase').click();

  await page.getByTestId('open-folder-again').click();
  await page
    .getByTestId('folder-mismatch-dialog')
    .getByRole('button', { name: 'Use this folder' })
    .click();
  await waitForIndex(page);
}

test.describe('with the directory picker and another folder', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('stores the handle of an accepted folder and keeps the name', async ({
    page,
    appUrl,
  }) => {
    await bindTheBatToReaderCases(page, appUrl);

    expect(await readRecords(page)).toEqual([
      { id: 'reader-cases', rootName: 'reader-cases', hasHandle: true },
    ]);
  });

  test('opens the bound folder under its archive after a reload', async ({
    page,
    appUrl,
  }) => {
    await bindTheBatToReaderCases(page, appUrl);

    await page.goto(appUrl);

    await expect(page.getByTestId('archive-name')).toHaveText('reader-cases');
    await waitForIndex(page);
    expect(archiveParam(page)).toBe('reader-cases');
    expect(await readRecords(page)).toEqual([
      { id: 'reader-cases', rootName: 'reader-cases', hasHandle: true },
    ]);
  });
});

test.describe('with an index in memory', () => {
  test.skip(({ browserName, origin }) => keepsIndex({ browserName, origin }));

  test('still asks for the folder', async ({ page, appUrl }) => {
    await openReaderCases(page, appUrl);

    await page.goto(appUrl);
    await expect(page.getByTestId('remembered-archive')).toContainText(
      'Choose the folder again.',
    );
  });
});
