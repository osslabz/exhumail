import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  FIXTURE_NOW,
  folderItem,
  folderRow,
  openIndexDetails,
  openReaderCases,
  openViaInput,
  READER_CASES_COUNT_TEXT,
  waitForIndex,
} from './helpers/archiveFixtures';
import { SQLITE_WASM, WORKER_SCRIPT } from './helpers/buildOutput';
import { collectCspViolations } from './helpers/cspViolations';
import {
  becomeControlled,
  requestUpdate,
  serveDistCopy,
} from './helpers/distServer';
import { keepsIndex, SKIP_REASON } from './helpers/engineSupport';
import { expect, test } from './helpers/fixtures';
import {
  MANY_FOLDERS,
  READER_EDGE_SUBJECTS,
  writeDeletedCopyArchive,
  writeLargeArchive,
  writeLargeSparseArchive,
  writeManyFolderArchive,
  writeProblemArchive,
  writeReaderEdgeArchive,
} from './helpers/generatedArchives';
import {
  pickFromOpfs,
  removeOpfsFolder,
  stubDirectoryPicker,
} from './helpers/opfsFolder';
import {
  MISMATCH_QUESTION,
  rememberWithoutIndex,
  reopenFromIndex,
} from './helpers/rememberedRecords';
import { openMessage, rowBySubject } from './helpers/messageList';
import { READER_SUBJECTS } from '../../scripts/fixtures/readerCases';
import { control } from './helpers/controls';

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

// Each test opens its own archive in its own context, so the tests need not wait for one another.
test.describe.configure({ mode: 'parallel' });

// Large enough that indexing still runs while axe scans.
const LARGE_ARCHIVE_MESSAGES = 5000;

// The message frame's content is the mail's, not the app's.
const violationsOfApp = async (page: Page): Promise<string[]> => {
  const results = await new AxeBuilder({ page })
    .exclude('[data-testid="message-body"]')
    .analyze();
  return results.violations.map(
    ({ id, nodes }) => `${id}: ${nodes.map((n) => n.target).join(' | ')}`,
  );
};

/** Opens reader-cases in this colour scheme with the HTML showcase in the reader. */
async function openArchiveView(
  page: Page,
  appUrl: string,
  colorScheme: 'light' | 'dark',
): Promise<void> {
  await page.emulateMedia({ colorScheme });
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openMessage(page, READER_SUBJECTS.html);
  await expect(page.getByTestId('message-body')).toBeVisible();
}

/** Shows deleted messages and searches the deleted draft, so the list holds only its row. */
async function showDeletedDraft(page: Page): Promise<void> {
  await control(page, 'showDeleted').check();
  await control(page, 'search').fill('deleted draft');
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  await expect(page.getByTestId('row-subject')).toHaveText('Deleted draft');
}

async function selectOnlyRow(page: Page): Promise<void> {
  await page.getByTestId('message-row').click();
  await expect(page.getByTestId('message-row')).toHaveAttribute(
    'aria-selected',
    'true',
  );
}

test('the start screen has no axe violations', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await expect(page.getByTestId('folder-input')).toBeAttached();

  const results = await new AxeBuilder({ page }).analyze();

  expect(results.violations.map(({ id }) => id)).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the no-archive result has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await openViaInput(page, FIXTURE_DIRS.noArchive);
    await expect(page.getByTestId('no-archive-result')).toBeVisible();
    await expect(page.getByTestId('folder-help')).toHaveAttribute('open', '');

    const results = await new AxeBuilder({ page }).analyze();

    expect(results.violations.map(({ id }) => id)).toEqual([]);
  });
}

test('the remove dialog has no axe violations', async ({ page, appUrl }) => {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await rememberWithoutIndex(page, 'alpha');
  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Remove alpha' }).click();
  await expect(page.getByTestId('remove-archive-dialog')).toHaveJSProperty(
    'open',
    true,
  );

  const results = await new AxeBuilder({ page }).analyze();

  expect(results.violations.map(({ id }) => id)).toEqual([]);
  expect(await violations()).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the same-named remembered archives have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await rememberWithoutIndex(page, 'mail', Date.UTC(2026, 10, 3, 12), 'Mail');
    await rememberWithoutIndex(
      page,
      'mail-2',
      Date.UTC(2026, 11, 4, 12),
      'Mail',
    );
    await page.goto(appUrl);
    await expect(
      page.getByRole('button', { name: /^Reopen Mail\. Last opened / }),
    ).toHaveCount(2);

    expect(await violationsOfApp(page)).toEqual([]);
  });

  test(`the starting and second-tab pages have no axe violations in ${colorScheme} mode`, async ({
    context,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    test.skip(!keepsIndex(support), SKIP_REASON.needsPool);
    const pageA = await context.newPage();
    await pageA.goto('/');
    await expect(pageA.getByTestId('storage-mode')).toHaveAttribute(
      'data-mode',
      'opfs-sahpool',
    );
    const pageB = await context.newPage();
    await pageB.emulateMedia({ colorScheme });
    await pageB.goto('/');

    await expect(pageB.getByTestId('starting')).toBeVisible();
    expect(await violationsOfApp(pageB)).toEqual([]);

    await expect(pageB.getByTestId('storage-locked')).toBeVisible({
      timeout: 15_000,
    });
    expect(await violationsOfApp(pageB)).toEqual([]);
  });

  test(`the startup error page has no axe violations in ${colorScheme} mode`, async ({
    page,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    test.skip(!support.shippedFiles, SKIP_REASON.shippedFiles);
    await page.emulateMedia({ colorScheme });
    await page.route(SQLITE_WASM, (route) => route.abort());
    await page.goto('/');

    await expect(page.getByTestId('startup-error')).toBeVisible({
      timeout: 10_000,
    });
    expect(await violationsOfApp(page)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the startup error after a worker failure has no axe violations in ${colorScheme} mode`, async ({
    page,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.route(WORKER_SCRIPT, (route) => route.abort());
    await page.goto('/');

    await expect(page.getByTestId('startup-error')).toHaveText(
      'Exhumail could not start: Its background process stopped.',
      { timeout: 10_000 },
    );
    expect(await violationsOfApp(page)).toEqual([]);
  });

  test(`the update notice has no axe violations in ${colorScheme} mode`, async ({
    page,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    const server = await serveDistCopy();
    try {
      await becomeControlled(page, server.url);
      await requestUpdate(page, server);

      expect(await violationsOfApp(page)).toEqual([]);
    } finally {
      await server.close();
    }
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the archive view and its advanced search have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
  }) => {
    await openArchiveView(page, appUrl, colorScheme);
    expect(await violationsOfApp(page)).toEqual([]);

    await control(page, 'advancedSearchToggle').click();
    await expect(page.getByTestId('advanced-search')).toBeVisible();
    expect(await violationsOfApp(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('advanced-search')).toBeHidden();
  });

  test(`the archive view's search result and list focus have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
  }) => {
    await openArchiveView(page, appUrl, colorScheme);

    await control(page, 'search').fill('showcase');
    await expect(page.getByTestId('message-count')).toHaveText('1 message');
    expect(await violationsOfApp(page)).toEqual([]);
    await page.getByTestId('message-list').focus();
    expect(await violationsOfApp(page)).toEqual([]);
  });

  test(`the archive view's deleted draft result and selection have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
  }) => {
    await openArchiveView(page, appUrl, colorScheme);

    await showDeletedDraft(page);
    expect(await violationsOfApp(page)).toEqual([]);
    await selectOnlyRow(page);
    expect(await violationsOfApp(page)).toEqual([]);
  });

  test(`the archive view's search focus and empty result have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
  }) => {
    await openArchiveView(page, appUrl, colorScheme);
    const search = control(page, 'search');
    const count = page.getByTestId('message-count');
    await showDeletedDraft(page);
    await selectOnlyRow(page);

    await search.focus();
    expect(await violationsOfApp(page)).toEqual([]);
    await control(page, 'showDeleted').uncheck();
    await search.fill('zzzz');
    await page.keyboard.press('Escape');
    await expect(count).toHaveText('No messages');
    await expect(page.getByRole('group', { name: 'Messages' })).toBeFocused();
    expect(await violationsOfApp(page)).toEqual([]);
    await search.fill('');
    await expect(count).toHaveText(READER_CASES_COUNT_TEXT);
  });

  test(`the archive view's folder and sort states have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
  }) => {
    await openArchiveView(page, appUrl, colorScheme);

    const inbox = folderItem(page, 'Inbox');
    await folderRow(page, 'Inbox').click();
    await expect(inbox).toHaveAttribute('aria-selected', 'true');
    await control(page, 'search').focus();
    expect(await violationsOfApp(page)).toEqual([]);
    await inbox.focus();
    expect(await violationsOfApp(page)).toEqual([]);

    await control(page, 'sortSenderAToZ').click();
    await expect(
      page.getByRole('columnheader', { name: /^From/ }),
    ).toHaveAttribute('aria-sort', 'ascending');
    expect(await violationsOfApp(page)).toEqual([]);
    await control(page, 'sortDateNewestFirst').click();
    await expect(control(page, 'sortDateOldestFirst')).toHaveAttribute(
      'data-direction',
      'newest',
    );
  });

  test(`the archive view's dialogs have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
  }) => {
    await openArchiveView(page, appUrl, colorScheme);

    const details = await openIndexDetails(page);
    expect(await violationsOfApp(page)).toEqual([]);
    await details.getByRole('button', { name: 'Close' }).click();
    await expect(details).toHaveJSProperty('open', false);

    await control(page, 'openShortcuts').click();
    const shortcuts = page.getByTestId('shortcuts-dialog');
    await expect(shortcuts).toHaveJSProperty('open', true);
    expect(await violationsOfApp(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(shortcuts).toHaveJSProperty('open', false);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`index details with many folders has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    tempDir,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await openViaInput(page, writeManyFolderArchive(tempDir, MANY_FOLDERS));
    await waitForIndex(page);
    await openIndexDetails(page);

    expect(await violationsOfApp(page)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the archive opened from its index has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    test.skip(!keepsIndex(support), SKIP_REASON.needsKeptIndex);
    await page.emulateMedia({ colorScheme });
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await expect(page.getByTestId('index-only')).toBeVisible();

    expect(await violationsOfApp(page)).toEqual([]);

    await page
      .getByTestId('message-row')
      .filter({ hasText: 'Plain text note' })
      .click();
    await expect(page.getByTestId('indexed-headers')).toBeVisible();
    expect(await violationsOfApp(page)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the folder-unavailable banner has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await stubDirectoryPicker(page);
    await page.goto(appUrl);
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await waitForIndex(page);
    await removeOpfsFolder(page, 'thunderbird-profile');
    await page.goto(appUrl);
    await expect(page.getByTestId('folder-unavailable')).toBeVisible();
    await expect(page.getByTestId('message-row').first()).toBeVisible();

    expect(await violationsOfApp(page)).toEqual([]);

    await page.getByTestId('message-row').first().click();
    await expect(page.getByTestId('reader-needs-folder')).toBeVisible();
    expect(await violationsOfApp(page)).toEqual([]);
  });

  test(`the folder mismatch dialog has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();
    await page
      .getByTestId('open-folder-again-input')
      .setInputFiles(FIXTURE_DIRS.thebat);
    const dialog = page.getByTestId('folder-mismatch-dialog');
    await expect(dialog).toHaveJSProperty('open', true);
    await expect(dialog).toContainText(MISMATCH_QUESTION);

    expect(await violationsOfApp(page)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the narrow layout has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.setViewportSize({ width: 390, height: 844 });
    await openArchiveView(page, appUrl, colorScheme);
    expect(await violationsOfApp(page)).toEqual([]);

    await page.getByRole('button', { name: 'Messages', exact: true }).click();
    await expect(page.getByTestId('list-pane')).toBeVisible();
    expect(await violationsOfApp(page)).toEqual([]);

    await page.getByRole('button', { name: 'Folders', exact: true }).click();
    await expect(page.getByTestId('folders-pane')).toBeVisible();
    expect(await violationsOfApp(page)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the reader edge cases have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    tempDir,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await openViaInput(page, writeReaderEdgeArchive(tempDir));
    await waitForIndex(page);
    await page
      .getByTestId('message-row')
      .filter({ hasText: READER_EDGE_SUBJECTS.links })
      .click();
    await expect(page.getByTestId('message-text')).toBeVisible();

    expect(await violationsOfApp(page)).toEqual([]);

    await control(page, 'search').fill('example');
    await expect(
      page.getByTestId('message-text').getByRole('link').locator('mark'),
    ).toHaveCount(4);
    expect(await violationsOfApp(page)).toEqual([]);

    await control(page, 'search').fill('');
    await page
      .getByTestId('message-row')
      .filter({ hasText: READER_EDGE_SUBJECTS.recipients })
      .click();
    const showAll = page.getByRole('button', { name: 'Show all 60' });
    await expect(showAll).toBeVisible();
    expect(await violationsOfApp(page)).toEqual([]);

    await showAll.click();
    await expect(page.getByRole('button', { name: 'Show fewer' })).toHaveCount(
      1,
    );
    expect(await violationsOfApp(page)).toEqual([]);

    await page
      .getByTestId('message-row')
      .filter({ hasText: READER_EDGE_SUBJECTS.rtl })
      .click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      READER_EDGE_SUBJECTS.rtl,
    );
    expect(await violationsOfApp(page)).toEqual([]);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`indexing in progress has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    tempDir,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeLargeArchive(tempDir, LARGE_ARCHIVE_MESSAGES),
    );
    await expect(page.getByTestId('index-progress')).toBeVisible();

    expect(await violationsOfApp(page)).toEqual([]);

    await control(page, 'cancelIndex').click();
    await expect(page.getByTestId('index-status')).toHaveText(
      'Indexing canceled.',
    );
  });

  test(`the memory warning has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    tempDir,
    support,
  }) => {
    test.skip(keepsIndex(support), SKIP_REASON.needsMemoryIndex);
    test.skip(support.project !== 'chromium-file', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await openViaInput(page, writeLargeSparseArchive(tempDir));
    await expect(page.getByTestId('memory-warning')).toContainText('1.1 GB');

    expect(await violationsOfApp(page)).toEqual([]);
  });

  test(`the reader error has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    tempDir,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await openViaInput(page, writeProblemArchive(tempDir));
    await waitForIndex(page);
    await rowBySubject(page, '(no subject)').click();
    await expect(page.getByTestId('reader-error')).toBeVisible();

    expect(await violationsOfApp(page)).toEqual([]);
  });

  test(`the copies of a message with a deleted copy have no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    tempDir,
    support,
  }) => {
    test.skip(support.project !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await openViaInput(page, writeDeletedCopyArchive(tempDir));
    await waitForIndex(page);
    await control(page, 'showDeleted').check();
    await openMessage(page, 'Kept and deleted');
    const copies = page.getByTestId('message-location');
    await expect(copies).toHaveCount(2);
    await expect(copies.filter({ hasText: / \(deleted\)$/ })).toHaveCount(1);

    expect(await violationsOfApp(page)).toEqual([]);
  });
}

test('exposes tree, listbox and splitters with their roles', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openMessage(page, READER_SUBJECTS.html);
  await expect(page.getByTestId('message-body')).toBeVisible();

  await expect(page.getByRole('tree', { name: 'Folders' })).toHaveCount(1);
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await expect(page.getByRole('treeitem', { name: 'Bulk 1200' })).toHaveCount(
    1,
  );
  await expect(page.getByRole('listbox', { name: 'Messages' })).toHaveCount(1);
  const separators = page.getByRole('separator');
  await expect(separators).toHaveCount(2);
  for (const separator of await separators.all()) {
    await expect(separator).toHaveAttribute('aria-valuenow', /^\d+$/);
  }
  await expect(page.getByRole('search')).toHaveCount(1);
  await expect(
    page.getByRole('region', { name: 'Message', exact: true }),
  ).toHaveCount(1);
});
