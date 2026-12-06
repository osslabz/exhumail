import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { capture } from '../../src/core/indexedAccess.ts';
import { describeMessageCount } from '../../src/ui/list/rowText.ts';
import {
  FIXTURE_DIRS,
  folderCount,
  indexReaderCases,
  openIndexDetails,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { STORAGE_LOCKED_TEXT } from './helpers/engineSupport';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import {
  copyFixtureToOpfs,
  setPickerTarget,
  stubDirectoryPicker,
} from './helpers/opfsFolder';
import {
  MANY_FOLDERS,
  writeLargeArchive,
  writeLargeMailboxArchive,
  writeManyFolderArchive,
  writeProblemArchive,
} from './helpers/generatedArchives';

const LARGE_ARCHIVE_MESSAGES = 5000;
const INDEX_TIMEOUT_MS = 120_000;
const RELOADS_WHILE_INDEXING = 5;

type ProgressTexts = Window & { __progressTexts?: string[] };

let tempDir: string;

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'exhumail-e2e-'));
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

skipFileOriginOutsideChromium();

const folderRowIn = (dialog: Locator, folderPath: string) =>
  dialog.locator(
    `[data-testid="index-folder"][data-folder-path="${folderPath}"]`,
  );

const messagesOf = async (row: Locator) =>
  Number(await row.getByTestId('index-folder-messages').textContent());

/** Waits until the tree's count of the folder equals the list's count, then returns it. */
async function treeCountMatchingList(
  page: Page,
  folder: string,
): Promise<string> {
  // Neither may exist yet, and allTextContents reads without waiting for one.
  const textOf = async (locator: Locator) =>
    (await locator.allTextContents()).join('').trim();
  const tree = folderCount(page, folder);
  const listed = page.getByTestId('message-count');
  let count = '';
  // The list and the counts reload after a run ends, so only their agreement marks the final count.
  await expect
    .poll(async () => {
      count = await textOf(tree);
      return `${count} ${await textOf(listed)}`;
    })
    .toMatch(/^(\d+) \1 messages?$/);
  return count;
}

test('indexes the opened folder and reports completion', async ({
  page,
  appUrl,
}) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);

  const statusBar = page.getByTestId('status-bar');
  await waitForIndex(page);
  await expect(statusBar.getByTestId('index-status')).toHaveText(
    'Index complete.',
  );
  await expect(page.getByTestId('index-problem-count')).toHaveCount(0);
  await expect(page.getByTestId('storage-usage')).toHaveText(
    /^Storage: .+ of .+ used/,
  );

  const dialog = await openIndexDetails(page);
  await expect(dialog.getByTestId('index-problems')).toHaveCount(0);
  const expectedFolders = [
    ['Mail/Local Folders/Bulk', '1200'],
    ['Mail/Local Folders/Inbox', '3'],
    ['Mail/Local Folders/Inbox/Archiv', '2'],
  ] as const;
  for (const [folderPath, messages] of expectedFolders) {
    const row = folderRowIn(dialog, folderPath);
    await expect(row.getByTestId('index-folder-messages')).toHaveText(messages);
    await expect(row.getByTestId('index-folder-state')).toHaveText('complete');
  }
  await expect(dialog.getByTestId('index-folder')).toHaveCount(
    expectedFolders.length,
  );
  expect(await readViolations()).toEqual([]);
});

test('reports problems per kind', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, writeProblemArchive(tempDir));
  await waitForIndex(page);

  // No retrying: the details must already be those of the finished run.
  expect(await page.getByTestId('index-problem-count').count()).toBe(1);
  await expect(page.getByTestId('index-problem-count')).toHaveText('1 problem');
  const dialog = await openIndexDetails(page);
  const problems = dialog.getByTestId('index-problem');
  await expect(problems).toHaveCount(1);
  await expect(problems).toHaveAttribute('data-kind', 'parse-error');
  await expect(problems).toHaveText('1 message could not be parsed');
});

test('opens index details as a modal dialog', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);

  const dialog = await openIndexDetails(page);
  await expect(
    dialog.getByRole('heading', { name: 'Index details' }),
  ).toBeVisible();
  expect(
    await dialog.evaluate((element) =>
      element.contains(document.activeElement),
    ),
  ).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveJSProperty('open', false);
  await expect(page.getByTestId('open-index-details')).toBeFocused();

  await openIndexDetails(page);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveJSProperty('open', false);
});

test('shows the folder tree counts in index details', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(
    page,
    writeManyFolderArchive(mkdtempSync(join(tempDir, 'counts-')), 3),
  );
  await waitForIndex(page);
  const messagesIn = (dialog: Locator) =>
    dialog
      .locator('[data-testid="index-folder"][data-folder-path="Folder 01"]')
      .getByTestId('index-folder-messages');

  await expect(folderCount(page, 'Folder 01')).toHaveText('2');
  let dialog = await openIndexDetails(page);
  await expect(messagesIn(dialog)).toHaveText('2');
  await page.keyboard.press('Escape');

  await page.getByTestId('show-deleted').check();
  await expect(folderCount(page, 'Folder 01')).toHaveText('3');
  dialog = await openIndexDetails(page);
  await expect(messagesIn(dialog)).toHaveText('3');
});

test('opens index details at the top with many folders', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(
    page,
    writeManyFolderArchive(mkdtempSync(join(tempDir, 'many-')), MANY_FOLDERS),
  );
  await waitForIndex(page);

  const dialog = await openIndexDetails(page);
  const folders = dialog.getByRole('region', { name: 'Indexed folders' });
  await expect(folders).toBeFocused();
  await expect(
    dialog.getByRole('heading', { name: 'Index details' }),
  ).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
  await expect(folders.getByRole('row').nth(1)).toBeInViewport();
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
});

test.describe('cancel and resume', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('lists messages while indexing', async ({ page, appUrl }) => {
    test.setTimeout(180_000);
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeArchive(
        mkdtempSync(join(tempDir, 'listing-')),
        LARGE_ARCHIVE_MESSAGES,
      ),
    );

    await expect(page.getByTestId('index-progress')).toBeVisible();
    await expect(page.getByTestId('message-count')).toHaveText(
      /^[1-9]\d* messages?$/,
    );

    await page.getByTestId('cancel-index').click();
    await expect(page.getByTestId('index-status')).toHaveText(
      'Indexing canceled.',
    );
    const indexed = await treeCountMatchingList(page, 'Inbox');
    const dialog = await openIndexDetails(page);
    await expect(
      folderRowIn(dialog, 'Inbox').getByTestId('index-folder-messages'),
    ).toHaveText(indexed);
  });

  test('announces the list once indexing ends', async ({ page, appUrl }) => {
    test.setTimeout(180_000);
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeArchive(
        mkdtempSync(join(tempDir, 'announce-')),
        LARGE_ARCHIVE_MESSAGES,
      ),
    );

    await expect(page.getByTestId('index-status')).toHaveText(
      'Index complete.',
      { timeout: INDEX_TIMEOUT_MS },
    );
    await expect(page.getByTestId('list-announcement')).toHaveText(
      describeMessageCount(LARGE_ARCHIVE_MESSAGES),
    );
  });

  test('names the mailbox it indexes', async ({ page, appUrl }) => {
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeMailboxArchive(
        mkdtempSync(join(tempDir, 'naming-')),
        'Mail.sbd/Inbox',
        LARGE_ARCHIVE_MESSAGES,
      ),
    );

    await expect(page.getByTestId('index-progress')).toContainText(
      /^Indexing Mail\/Inbox: \d+ of 1 mailbox, /,
    );
  });

  test('leaves focus the user moved while the run winds down', async ({
    page,
    appUrl,
  }) => {
    test.setTimeout(180_000);
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeArchive(
        mkdtempSync(join(tempDir, 'cancel-focus-')),
        LARGE_ARCHIVE_MESSAGES,
      ),
    );

    await expect(page.getByTestId('index-progress')).toContainText(
      /, [1-9]\d* messages?,/,
    );
    const searchBox = page.getByRole('searchbox', { name: 'Search mail' });
    const search = await searchBox.elementHandle();
    // In one task, so the worker cannot end the run before the focus moves.
    await page
      .getByRole('button', { name: 'Cancel' })
      .evaluate((cancel, box) => {
        cancel.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        box?.focus();
      }, search);
    await expect(page.getByTestId('index-status')).toHaveText(
      'Indexing canceled.',
    );
    await expect(
      page.getByRole('button', { name: 'Resume indexing' }),
    ).toBeVisible();
    await expect(searchBox).toBeFocused();
  });

  test('cancels and resumes indexing', async ({ page, appUrl }) => {
    test.setTimeout(180_000);
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeArchive(tempDir, LARGE_ARCHIVE_MESSAGES),
    );

    const progress = page.getByTestId('index-progress');
    await expect(progress).toContainText(/, [1-9]\d* messages?,/);
    await page.getByTestId('cancel-index').click();
    await expect(page.getByTestId('index-status')).toHaveText(
      'Indexing canceled.',
    );
    await expect(
      page.getByRole('button', { name: 'Resume indexing' }),
    ).toBeFocused();
    expect(
      await page.evaluate(() => document.activeElement === document.body),
    ).toBe(false);

    await treeCountMatchingList(page, 'Inbox');
    let dialog = await openIndexDetails(page);
    let row = folderRowIn(dialog, 'Inbox');
    await expect(row.getByTestId('index-folder-state')).toHaveText(
      'incomplete',
    );
    const indexed = await messagesOf(row);
    expect(indexed).toBeLessThan(LARGE_ARCHIVE_MESSAGES);
    await page.keyboard.press('Escape');

    await page.evaluate(() => {
      const seen = window as ProgressTexts;
      seen.__progressTexts = [];
      new MutationObserver(() => {
        const text = document.querySelector(
          '[data-testid="index-progress"]',
        )?.textContent;
        if (text) seen.__progressTexts?.push(text);
      }).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await page.getByTestId('resume-index').click();
    await expect(page.getByTestId('index-status')).toHaveText(
      'Index complete.',
      { timeout: INDEX_TIMEOUT_MS },
    );

    const texts = await page.evaluate(
      () => (window as ProgressTexts).__progressTexts ?? [],
    );
    // Before the first count arrives the line reads "Indexing…", which has no count to check.
    const counted = texts.flatMap((text) => {
      const match = /, (\d+) messages?,/.exec(text);
      return match ? [{ text, messages: Number(capture(match, 1)) }] : [];
    });
    expect(counted).not.toEqual([]);
    expect(counted[0]?.text).toMatch(/^Indexing Inbox: 0 of 1 mailbox, /);
    for (const { text, messages } of counted) {
      expect(messages, text).toBeGreaterThanOrEqual(indexed);
    }

    dialog = await openIndexDetails(page);
    row = folderRowIn(dialog, 'Inbox');
    await expect(row.getByTestId('index-folder-state')).toHaveText('complete');
    await expect(row.getByTestId('index-folder-messages')).toHaveText(
      String(LARGE_ARCHIVE_MESSAGES),
    );
  });
});

test.describe('storage usage', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  type EstimateCounter = Window & { __estimateCalls?: number };

  test('reads the storage usage once per index report', async ({
    page,
    appUrl,
  }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      const counter = window as EstimateCounter;
      counter.__estimateCalls = 0;
      const storage = navigator.storage;
      const estimate = storage.estimate.bind(storage);
      storage.estimate = () => {
        counter.__estimateCalls = (counter.__estimateCalls ?? 0) + 1;
        return estimate();
      };
    });
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeArchive(
        mkdtempSync(join(tempDir, 'estimate-')),
        LARGE_ARCHIVE_MESSAGES,
      ),
    );
    await expect(page.getByTestId('index-progress')).toBeVisible();
    await expect(page.getByTestId('index-status')).toHaveText(
      'Index complete.',
      { timeout: INDEX_TIMEOUT_MS },
    );

    // On mount, for the opened index's report, for the finished run's report.
    expect(
      await page.evaluate(() => (window as EstimateCounter).__estimateCalls),
    ).toBe(3);
  });
});

test.describe('closing while indexing', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('shows no index error after Close', async ({ page, appUrl }) => {
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeArchive(
        mkdtempSync(join(tempDir, 'closing-')),
        LARGE_ARCHIVE_MESSAGES,
      ),
    );
    await expect(page.getByTestId('index-progress')).toContainText(
      /, [1-9]\d* messages?,/,
    );
    await page.evaluate(() => {
      const seen = window as Window & { __indexErrors?: number };
      seen.__indexErrors = 0;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="index-error"]')) {
          seen.__indexErrors = (seen.__indexErrors ?? 0) + 1;
        }
      }).observe(document.body, { childList: true, subtree: true });
    });

    await page.getByTestId('close-archive').click();

    await expect(page.getByTestId('open-folder')).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as Window & { __indexErrors?: number }).__indexErrors,
      ),
    ).toBe(0);
  });
});

test.describe('reloading while indexing', () => {
  // OPFS handles stand in for the native picker, which only Chromium over http can stub here.
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('opens the archive again every time', async ({ page, appUrl }) => {
    test.setTimeout(180_000);
    const archiveDir = writeLargeArchive(
      mkdtempSync(join(tempDir, 'reloading-')),
      LARGE_ARCHIVE_MESSAGES,
    );
    await stubDirectoryPicker(page);
    await page.goto(appUrl);
    await copyFixtureToOpfs(page, archiveDir);
    await setPickerTarget(page, 'large-archive');
    await page.getByTestId('open-folder').click();

    for (let reload = 0; reload < RELOADS_WHILE_INDEXING; reload++) {
      await expect(page.getByTestId('index-progress')).toContainText(
        /, [1-9]\d* messages?,/,
      );
      await page.reload();
      await expect(page.getByTestId('folder-tree')).toBeVisible();
      await expect(page.getByTestId('storage-locked')).toHaveCount(0);
    }
    await expect(page.getByTestId('index-status')).toHaveText(
      'Index complete.',
      { timeout: INDEX_TIMEOUT_MS },
    );
  });
});

test.describe('a second tab', () => {
  test.skip(
    ({ browserName, origin }) =>
      !['chromium', 'firefox'].includes(browserName) || origin !== 'http',
  );

  test('stops with the locked message while the first holds the archive', async ({
    context,
    appUrl,
  }) => {
    const pageA = await context.newPage();
    await pageA.goto(appUrl);
    await openViaInput(pageA, FIXTURE_DIRS.readerCases);
    await waitForIndex(pageA);

    const pageB = await context.newPage();
    await pageB.goto(pageA.url());

    await expect(pageB.getByTestId('storage-locked')).toHaveText(
      STORAGE_LOCKED_TEXT,
      { timeout: INDEX_TIMEOUT_MS },
    );
    await expect(pageB.getByTestId('status-bar')).toHaveCount(0);
    await expect(pageA.getByTestId('index-status')).toHaveText(
      'Index complete.',
    );
  });
});

test.describe('persistent storage', () => {
  type PersistCounter = Window & { __persistCalls?: number };

  const persistCalls = (page: Page) =>
    page.evaluate(() => (window as PersistCounter).__persistCalls);

  test('requests persistent storage once when indexing starts', async ({
    page,
    appUrl,
    support,
  }) => {
    await page.addInitScript(() => {
      const counter = window as PersistCounter;
      counter.__persistCalls = 0;
      const persist: () => Promise<boolean> = Reflect.get(
        StorageManager.prototype,
        'persist',
      );
      // WebKit may collect navigator.storage's wrapper, and a property set on it, before the app reads it.
      StorageManager.prototype.persist = function (this: StorageManager) {
        counter.__persistCalls = (counter.__persistCalls ?? 0) + 1;
        return persist.call(this);
      };
    });
    await page.goto(appUrl);
    expect(await page.evaluate(() => navigator.storage.persisted())).toBe(
      false,
    );
    await expect(page.getByTestId('storage-mode')).toHaveAttribute(
      'data-mode',
      support.storageMode,
    );
    // An index in memory is gone with the page, so the app asks only for the pool.
    const requests = support.storageMode === 'opfs-sahpool' ? 1 : 0;
    await indexReaderCases(page);
    expect(await persistCalls(page)).toBe(requests);

    await page.getByTestId('close-archive').click();
    await indexReaderCases(page);

    expect(await persistCalls(page)).toBe(requests);
    const granted = await page.evaluate(() => navigator.storage.persisted());
    const usage = page.getByTestId('storage-usage');
    await expect(usage).toBeVisible();
    if (granted) await expect(usage).toHaveText(/ \(persistent\)$/);
    else await expect(usage).not.toHaveText(/persistent/);
  });
});
