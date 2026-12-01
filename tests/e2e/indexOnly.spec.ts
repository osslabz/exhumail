import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
  waitForIndex,
} from './archiveFixtures';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import { writeLargeArchive } from './generatedArchives';
import {
  copyFixtureToOpfs,
  setPickerTarget,
  stubDirectoryPicker,
} from './opfsFolder';

skipFileOriginOutsideChromium();

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

// Large enough that the cancel lands mid-run, small enough to finish within the timeout when four workers index at once.
const PARTIAL_ARCHIVE_MESSAGES = 3000;

const INDEX_ONLY_COPY =
  'Lists messages from the index. Open the folder again to read them.';

const archiveParam = (page: Page) =>
  new URL(page.url()).searchParams.get('archive');

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

// WebKit keeps the index in memory, so only Chromium and Firefox over http persist it.
const keepsIndex = ({
  browserName,
  origin,
}: {
  browserName: string;
  origin: string;
}) => browserName !== 'webkit' && origin === 'http';

const MISMATCH_QUESTION =
  "This folder isn't the one this archive was made from. Use it anyway?";

interface StoredRecord {
  id: string;
  rootName: string;
  hasHandle: boolean;
}

const readRecords = (page: Page): Promise<StoredRecord[]> =>
  page.evaluate(
    () =>
      new Promise<StoredRecord[]>((resolve, reject) => {
        const opening = indexedDB.open('exhumail');
        opening.onerror = () => reject(new Error(String(opening.error)));
        opening.onsuccess = () => {
          const db = opening.result;
          const reading = db
            .transaction('archives')
            .objectStore('archives')
            .getAll();
          reading.onerror = () => reject(new Error(String(reading.error)));
          reading.onsuccess = () => {
            db.close();
            resolve(
              (
                reading.result as {
                  id: string;
                  rootName: string;
                  handle?: unknown;
                }[]
              ).map(({ id, rootName, handle }) => ({
                id,
                rootName,
                hasHandle: handle !== undefined,
              })),
            );
          };
        };
      }),
  );

/** A remembered archive without a handle whose index was never written. */
const rememberWithoutIndex = (page: Page, id: string): Promise<void> =>
  page.evaluate(
    (archiveId) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('exhumail', 1);
        opening.onupgradeneeded = () => {
          opening.result.createObjectStore('archives', { keyPath: 'id' });
        };
        opening.onerror = () => reject(new Error(String(opening.error)));
        opening.onsuccess = () => {
          const db = opening.result;
          const transaction = db.transaction('archives', 'readwrite');
          transaction.objectStore('archives').put({
            id: archiveId,
            rootName: archiveId,
            lastOpenedAt: Date.now(),
          });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () =>
            reject(new Error(String(transaction.error)));
        };
      }),
    id,
  );

async function openReaderCases(page: Page, appUrl: string): Promise<string[]> {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
  return readFolderOutline(page);
}

async function reopenFromIndex(page: Page, appUrl: string): Promise<void> {
  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Reopen reader-cases' }).click();
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
}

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
      'Open the folder again to read messages.',
    );
    await expect(page.getByTestId('reader-needs-folder')).toHaveAttribute(
      'data-message-id',
      (await rowBySubject(page, 'HTML showcase').getAttribute(
        'data-message-id',
      )) ?? '',
    );

    await page
      .getByTestId('reopen-folder-input')
      .setInputFiles(FIXTURE_DIRS.readerCases);
    await waitForIndex(page);
    await expect(page.getByTestId('scan-summary')).toBeVisible();
    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'HTML showcase',
    );
  });

  test('binds a folder with the same name without asking', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();

    await page
      .getByTestId('reopen-folder-input')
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
      .getByTestId('reopen-folder-input')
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
      .getByTestId('reopen-folder-input')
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
    await page.getByTestId('reopen-folder').click();
    await expect(page.getByTestId('reopen-folder-error')).toContainText(
      'denied',
    );

    await page.evaluate(() => {
      (
        window as unknown as { showDirectoryPicker: unknown }
      ).showDirectoryPicker = () =>
        Promise.reject(new DOMException('cancelled', 'AbortError'));
    });
    await page.getByTestId('reopen-folder').click();

    await expect(page.getByTestId('reopen-folder-error')).toHaveCount(0);
  });
});

test.describe('after cancelled indexing', () => {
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
        'Indexing cancelled.',
      );

      await page.goto(appUrl);
      await page.getByTestId('remembered-archive').getByRole('button').click();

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
    await page.getByTestId('reopen-folder').click();

    await waitForIndex(page);
    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'HTML showcase',
    );
  });
});

test.describe('with the directory picker and another folder', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('stores the handle of an accepted folder and keeps the name', async ({
    page,
    appUrl,
  }) => {
    await stubDirectoryPicker(page);
    await openReaderCases(page, appUrl);
    await copyFixtureToOpfs(page, FIXTURE_DIRS.thebat);
    await reopenFromIndex(page, appUrl);
    await setPickerTarget(page, 'thebat-mail');
    await rowBySubject(page, 'HTML showcase').click();

    await page.getByTestId('reopen-folder').click();
    await page
      .getByTestId('folder-mismatch-dialog')
      .getByRole('button', { name: 'Use this folder' })
      .click();
    await waitForIndex(page);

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
