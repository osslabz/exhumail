import type { Locator, Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  FIXTURE_NOW,
  folderCount,
  folderItem,
  folderRow,
  openReaderCases,
  openViaInput,
  readFolderOutline,
  waitForIndex,
} from './helpers/archiveFixtures';
import {
  READER_CASES_COUNT_TEXT,
  READER_CASES_MESSAGES,
} from './helpers/readerCases';
import { collectCspViolations } from './helpers/cspViolations';
import { TYPE_AHEAD_RESET_MS } from '../../src/ui/archive/treeNavigation.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LONG_FOLDER_NAME,
  LONG_SUBJECT,
  READER_EDGE_SUBJECTS,
  RTL_SENDER,
  UNREAD_DELETED_SUBJECT,
  writeDuplicateArchive,
  writeLargeMailboxArchive,
  writeLongFolderNameArchive,
  writeLongSubjectCopyArchive,
  writeReaderEdgeArchive,
  writeUnreadDeletedArchive,
} from './helpers/generatedArchives';
import { expect, test } from './helpers/fixtures';
import { tokenColor } from './helpers/themeTokens';
import {
  openMessage,
  rowAt,
  rowBySubject,
  searchInput,
} from './helpers/messageList';
import { boxOf } from './helpers/boxes';
import { control } from './helpers/controls';

let tempDir: string;

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'exhumail-list-e2e-'));
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

const BULK_MESSAGES = 1200;
// Typed as a folder name, `?` would focus this folder and hide the shortcut sheet.
const QUESTION_FOLDER = '?Fragen';
const NEWEST_SUBJECTS = [
  'Shared message',
  'Plain text note',
  'HTML showcase',
  'Archived only',
];

const subjectsOfRows = (page: Page, count: number) =>
  Promise.all(
    Array.from({ length: count }, (_, index) =>
      rowAt(page, index).getByTestId('row-subject').textContent(),
    ),
  );

const search = (page: Page, text: string) => searchInput(page).fill(text);

async function expectInside(inner: Locator, outer: Locator): Promise<void> {
  const [innerEdges, outerEdges] = await Promise.all([
    boxOf(inner, 'the inner element'),
    boxOf(outer, 'the outer element'),
  ]);
  expect(innerEdges.y).toBeGreaterThanOrEqual(outerEdges.y);
  expect(innerEdges.y + innerEdges.height).toBeLessThanOrEqual(
    outerEdges.y + outerEdges.height + 1,
  );
}

test('lists the newest messages first', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  expect(await subjectsOfRows(page, 4)).toEqual(NEWEST_SUBJECTS);
  await expect(rowAt(page, 0).getByTestId('row-date')).toHaveText('07:00');
  await expect(rowAt(page, 0).getByTestId('row-date')).toHaveAttribute(
    'datetime',
    '2020-03-13T07:00:00.000Z',
  );
  await expect(rowAt(page, 0).getByTestId('row-locations')).toHaveText(
    '2 copies',
  );
  await expect(rowAt(page, 1).getByTestId('row-date')).toHaveText('11.03.2020');
  await expect(rowAt(page, 1).getByTestId('row-sender')).toHaveText(
    'Jürgen Müller',
  );
  for (const index of [0, 1, 3]) {
    await expect(rowAt(page, index).getByTestId('row-attachment')).toHaveCount(
      0,
    );
  }
  await expect(rowAt(page, 2).getByTestId('row-attachment')).toHaveAttribute(
    'aria-label',
    'Has attachments',
  );
});

test('marks unread and flagged messages', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  const plain = rowBySubject(page, 'Plain text note');
  await expect(plain).toHaveAttribute('data-unread', 'true');
  await expect(plain.getByTestId('row-subject')).toHaveCSS(
    'font-weight',
    '600',
  );
  const shared = rowBySubject(page, 'Shared message');
  await expect(shared).toHaveAttribute('data-unread', 'false');
  await expect(shared.getByTestId('row-subject')).toHaveCSS(
    'font-weight',
    '400',
  );
  const archived = rowBySubject(page, 'Archived only');
  await expect(archived).toHaveAttribute('data-flagged', 'true');
  await expect(archived.getByTestId('row-flag')).toHaveAttribute(
    'aria-label',
    'Flagged',
  );
  for (const index of [0, 1, 2]) {
    await expect(rowAt(page, index).getByTestId('row-flag')).toHaveCount(0);
  }
});

test('names unread and deleted rows', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  const plain = rowBySubject(page, 'Plain text note');
  await expect(plain).toHaveAccessibleName(/^Unread, Jürgen Müller/);
  const shared = rowBySubject(page, 'Shared message');
  await expect(shared).not.toHaveAccessibleName(/Unread/);
  await expect(shared).not.toHaveAccessibleName(/Deleted/);

  await search(page, 'note');
  await expect(plain.getByTestId('row-subject').locator('mark')).toHaveText(
    'note',
  );
  await expect(plain).toHaveAccessibleName(
    'Unread, Jürgen Müller Plain text note 11.03.2020',
  );
  await search(page, '');
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );

  await control(page, 'showDeleted').check();
  await expect(
    page.locator('[data-testid="message-row"][data-deleted="true"]'),
  ).toHaveAccessibleName(/^(Unread, deleted|Deleted), /);
});

test('names a row both unread and deleted', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, writeUnreadDeletedArchive(tempDir));
  await waitForIndex(page);
  await control(page, 'showDeleted').check();

  const doomed = rowBySubject(page, UNREAD_DELETED_SUBJECT);
  await expect(doomed).toHaveAttribute('data-unread', 'true');
  await expect(doomed).toHaveAttribute('data-deleted', 'true');
  await expect(doomed).toHaveAccessibleName(
    /^Unread, deleted, sender@example\.org Unread and deleted /,
  );
});

test('renders only the visible rows of a long list', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  expect(await page.getByTestId('message-row').count()).toBeLessThan(100);
  await expect(rowAt(page, 0)).toHaveAttribute(
    'aria-setsize',
    String(READER_CASES_MESSAGES),
  );
  await expect(rowAt(page, 0)).toHaveAttribute('aria-posinset', '1');

  await page
    .getByTestId('message-list')
    .evaluate((list) => (list.scrollTop = list.scrollHeight));
  const last = rowAt(page, 1203);
  await expect(last).toHaveAttribute(
    'aria-posinset',
    String(READER_CASES_MESSAGES),
  );
  await expect(last.getByTestId('row-subject')).toHaveText('Bulk message 0001');
});

test('searches as the user types', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await search(page, 'Stromrechnung');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  expect((await subjectsOfRows(page, 2)).sort()).toEqual([
    'HTML showcase',
    'Plain text note',
  ]);

  await search(page, 'zzzz');
  await expect(page.getByTestId('message-count')).toHaveText('No messages');
  await expect(page.getByTestId('list-empty')).toHaveText(
    'No messages match this search.',
  );

  await search(page, '');
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
});

test('clears the reader when a search finds nothing', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openMessage(page, 'Plain text note');

  await search(page, 'zzzz');
  await expect(page.getByTestId('message-count')).toHaveText('No messages');
  await expect(page.getByTestId('reader-placeholder')).toHaveText(
    'Select a message to read it.',
  );
});

test('marks search hits in senders and subjects', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const count = page.getByTestId('message-count');

  await search(page, 'showcase Ada');
  await expect(count).not.toHaveText(READER_CASES_COUNT_TEXT);
  const showcase = rowBySubject(page, 'HTML showcase');
  const subject = showcase.getByTestId('row-subject');
  await expect(subject.locator('mark')).toHaveText('showcase');
  await expect(showcase.getByTestId('row-sender').locator('mark')).toHaveText(
    'Ada',
  );
  await expect(subject).toHaveAttribute('title', 'HTML showcase');

  await search(page, '');
  await expect(count).toHaveText(READER_CASES_COUNT_TEXT);
  await expect(page.getByTestId('message-list').locator('mark')).toHaveCount(0);
});

test('shows query warnings', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await search(page, 'is:foo');
  await expect(page.getByTestId('search-warning')).toHaveText(
    'Unknown value: is:foo',
  );
});

test('announces query warnings in a region that is always there', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const region = page.getByRole('status', { name: 'Search warnings' });
  await expect(region).toBeAttached();
  await expect(region).toHaveText('');

  await search(page, 'is:foo');
  await expect(region).toHaveText('Unknown value: is:foo');
});

test('warns about an unmatched parenthesis', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await search(page, '(Stromrechnung');
  await expect(page.getByTestId('search-warning')).toHaveText(
    'Unmatched parenthesis: (',
  );
});

test('warns that parentheses do not group terms', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await search(page, '(Stromrechnung OR showcase) report');
  await expect(page.getByTestId('search-warning')).toHaveText(
    'Parentheses do not group terms: ()',
  );
});

test('warns about a folder that does not exist', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await search(page, 'in:nowhere');
  await expect(page.getByTestId('search-warning')).toHaveText(
    'No such folder: nowhere',
  );

  await search(page, 'in:Archiv');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(page.getByTestId('search-warning')).toHaveCount(0);
});

test('moves through messages with the arrow keys', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const list = page.getByTestId('message-list');

  await rowAt(page, 0).click();
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ArrowDown');
  await expect(rowAt(page, 1)).toHaveAttribute('aria-selected', 'true');
  const id = await rowAt(page, 1).getAttribute('data-message-id');
  await expect(list).toHaveAttribute(
    'aria-activedescendant',
    `message-row-${id}`,
  );

  await page.keyboard.press('ArrowUp');
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(rowAt(page, 2)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('End');
  await expect(rowAt(page, 1203)).toHaveAttribute('aria-selected', 'true');
  await expectInside(rowAt(page, 1203), list);

  await page.keyboard.press('Home');
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');

  const pageRows = await list.evaluate((el) =>
    Math.floor(el.clientHeight / 28),
  );
  await page.keyboard.press('PageDown');
  await expect(rowAt(page, pageRows)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('PageUp');
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await page.keyboard.press('PageDown');
  await expect(rowAt(page, 1203)).toHaveAttribute('aria-selected', 'true');
  await expect(list).toBeFocused();
});

test('keeps the selection when the list was scrolled away', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const list = page.getByTestId('message-list');

  await rowAt(page, 5).click();
  await list.hover();
  await page.mouse.wheel(0, 100_000);
  await expect(rowAt(page, 1203)).toBeVisible();

  await page.keyboard.press('ArrowDown');
  await expect(rowAt(page, 6)).toHaveAttribute('aria-selected', 'true');
  await expectInside(rowAt(page, 6), list);
});

test('navigates the folder tree with arrow keys', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await page.getByTestId('folder-select').first().click();
  await page.keyboard.press('ArrowDown');
  await expect(folderItem(page, 'Mail')).toBeFocused();
  await expect(folderItem(page, 'Mail')).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await page.keyboard.press('ArrowDown');
  const local = folderItem(page, 'Local Folders');
  await expect(local).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await expect(local).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(local).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(folderItem(page, 'Bulk')).toBeFocused();

  await page.keyboard.press('End');
  await expect(folderItem(page, 'Archiv')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('treeitem').first()).toBeFocused();
  await expect(page.getByRole('treeitem').first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('filters by folder', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await expect(folderCount(page, 'Inbox')).toHaveText('3');
  await expect(folderCount(page, 'Archiv')).toHaveText('2');
  await expect(folderCount(page, 'Bulk')).toHaveText(String(BULK_MESSAGES));

  await folderRow(page, 'Archiv').click();
  await expect(folderItem(page, 'Archiv')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('search-scope')).toHaveText('Archiv');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  expect(await subjectsOfRows(page, 2)).toEqual([
    'Shared message',
    'Archived only',
  ]);

  await page.getByTestId('folder-select').first().click();
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
  await expect(page.getByTestId('search-scope')).toHaveText('All folders');
});

test('scopes the search to the selected folder', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await folderRow(page, 'Inbox').click();
  await search(page, 'text');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await control(page.getByRole('search'), 'clearScope').click();
  await expect(page.getByTestId('search-scope')).toHaveText('All folders');
  await expect(page.getByRole('treeitem').first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('message-count')).toHaveText('3 messages');
});

test('offers to search all folders when a folder has no match', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await folderRow(page, 'Archiv').click();
  await search(page, 'Stromrechnung');
  await expect(page.getByTestId('list-empty')).toHaveText(
    'No messages match this search in Archiv.',
  );
  await control(page.getByTestId('list-pane'), 'searchAllFolders').click();
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(page.getByTestId('search-scope')).toHaveText('All folders');
});

test('says when a folder is empty', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  await waitForIndex(page);

  await folderRow(page, 'Unsent Messages').click();
  await expect(page.getByTestId('list-empty')).toHaveText(
    'This folder is empty.',
  );
});

test('lists The Bat! messages', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thebat);
  await waitForIndex(page);

  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'Synthetic message 1',
  );
  await expect(rowAt(page, 1).getByTestId('row-subject')).toHaveText(
    'Synthetic message 0',
  );
  await expect(rowAt(page, 1).getByTestId('row-locations')).toHaveText(
    '3 copies',
  );
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`shows a pressed column header in the full text color in ${colorScheme}`, async ({
    page,
    appUrl,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

    const bySubject = control(page, 'sortSubjectAToZ');
    await expect(bySubject).toHaveCSS(
      'color',
      await tokenColor(page, '--muted'),
    );
    await bySubject.hover();
    await page.mouse.down();
    await expect(bySubject).toHaveCSS(
      'background-color',
      await tokenColor(page, '--control-active'),
    );
    await expect(bySubject).toHaveCSS('color', await tokenColor(page, '--fg'));
    await page.mouse.move(0, 0);
    await page.mouse.up();
  });
}

test('sorts by date and by relevance', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const sortOldestFirst = control(page, 'sortDateOldestFirst');
  const sortNewestFirst = control(page, 'sortDateNewestFirst');
  const byRelevance = control(page, 'sortRelevance');

  await expect(byRelevance).toHaveCount(0);
  await expect(sortOldestFirst).toHaveAttribute('data-direction', 'newest');
  await expect(page.getByTestId('sort-date')).toHaveAccessibleName(
    'Date, sort oldest first',
  );
  await sortOldestFirst.click();
  await expect(sortNewestFirst).toHaveAttribute('data-direction', 'oldest');
  await expect(page.getByTestId('sort-date')).toHaveAccessibleName(
    'Date, sort newest first',
  );
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'Bulk message 0001',
  );
  await sortNewestFirst.click();
  await expect(sortOldestFirst).toHaveAttribute('data-direction', 'newest');
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'Shared message',
  );

  await search(page, 'Stromrechnung');
  await expect(byRelevance).toHaveAttribute('aria-pressed', 'false');
  await byRelevance.click();
  await expect(byRelevance).toHaveAttribute('aria-pressed', 'true');
  await expect(sortNewestFirst).toHaveAttribute('data-direction', 'none');

  await sortNewestFirst.click();
  await expect(sortOldestFirst).toHaveAttribute('data-direction', 'newest');
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'Plain text note',
  );
  await expect(rowAt(page, 1).getByTestId('row-subject')).toHaveText(
    'HTML showcase',
  );
  await sortOldestFirst.click();
  await expect(sortNewestFirst).toHaveAttribute('data-direction', 'oldest');
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'HTML showcase',
  );
  await expect(rowAt(page, 1).getByTestId('row-subject')).toHaveText(
    'Plain text note',
  );
});

test('sorts by sender and subject from the column headers', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const sortSenderAToZ = control(page, 'sortSenderAToZ');
  const sortSenderZToA = control(page, 'sortSenderZToA');
  const fromHeader = page.getByRole('columnheader', { name: /^From/ });

  await expect(page.getByTestId('sort-sender')).toHaveAccessibleName(
    'From, sort A to Z',
  );
  await sortSenderAToZ.click();
  await expect(fromHeader).toHaveAttribute('aria-sort', 'ascending');
  await expect(rowAt(page, 0).getByTestId('row-sender')).toHaveText(
    'Ada Example',
  );
  await expect(page.getByTestId('sort-sender')).toHaveAccessibleName(
    'From, sort Z to A',
  );
  await sortSenderZToA.click();
  await expect(fromHeader).toHaveAttribute('aria-sort', 'descending');
  await expect(rowAt(page, 0).getByTestId('row-sender')).toHaveText(
    'Jürgen Müller',
  );

  await control(page, 'sortSubjectAToZ').click();
  await expect(fromHeader).not.toHaveAttribute('aria-sort');
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'Archived only',
  );
  await control(page, 'sortSubjectZToA').click();
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'Shared message',
  );

  await search(page, 'Stromrechnung');
  await expect(control(page, 'sortRelevance')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await control(page, 'sortRelevance').click();
  await expect(
    page.getByRole('columnheader', { name: /^Subject/ }),
  ).not.toHaveAttribute('aria-sort');
});

test('collapses folders and remembers it', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const outline = await readFolderOutline(page);

  await folderRow(page, 'Local Folders').getByTestId('folder-toggle').click();
  await expect(folderItem(page, 'Local Folders')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(folderRow(page, 'Inbox')).toBeHidden();
  expect(await readFolderOutline(page)).toEqual(outline);

  await control(page, 'closeArchive').click();
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await expect(folderItem(page, 'Local Folders')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(folderRow(page, 'Inbox')).toBeHidden();

  await folderRow(page, 'Local Folders').getByTestId('folder-toggle').click();
  await expect(folderItem(page, 'Local Folders')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(folderRow(page, 'Inbox')).toBeVisible();
});

test('shows deleted messages behind the toggle', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await control(page, 'showDeleted').check();
  await expect(page.getByTestId('message-count')).toHaveText('1205 messages');
  const deleted = rowAt(page, 1);
  await expect(deleted.getByTestId('row-subject')).toHaveText('Deleted draft');
  await expect(deleted).toHaveAttribute('data-deleted', 'true');
  await expect(deleted.getByTestId('row-subject')).toHaveCSS(
    'text-decoration-line',
    'line-through',
  );
  await expect(folderCount(page, 'Inbox')).toHaveText('4');

  await control(page, 'showDeleted').uncheck();
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
});

test('says how many deleted messages are hidden', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await expect(page.getByTestId('deleted-hidden')).toHaveText(
    '1 deleted hidden',
  );
  await control(page, 'showDeleted').check();
  await expect(page.getByTestId('message-count')).toHaveText('1205 messages');
  await expect(page.getByTestId('deleted-hidden')).toHaveCount(0);
});

test('the list page has no CSP violations', async ({ page, appUrl }) => {
  const readViolations = await collectCspViolations(page);
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await page
    .getByTestId('message-list')
    .evaluate((list) => (list.scrollTop = list.scrollHeight));
  await search(page, 'Stromrechnung');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await control(page, 'sortDateNewestFirst').click();
  await folderRow(page, 'Inbox').click();
  await expect(page.getByTestId('search-scope')).toHaveText('Inbox');

  expect(await readViolations()).toEqual([]);
});

test('runs the search after 200 ms, or at once on Enter', async ({
  page,
  appUrl,
}) => {
  await page.clock.install({ time: FIXTURE_NOW });
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await page.clock.pauseAt(new Date('2020-03-13T13:00:00Z'));
  const count = page.getByTestId('message-count');

  await search(page, 'Stromrechnung');
  await page.keyboard.press('Enter');
  await expect(count).toHaveText('2 messages');

  await search(page, 'zzzz');
  await page.clock.runFor(199);
  await expect(count).toHaveText('2 messages');
  await page.clock.runFor(1);
  await expect(count).toHaveText('No messages');
});

test('shows a failed search and recovers', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  // SQLite refuses 500 terms or more in a compound select.
  await search(page, Array.from({ length: 500 }, () => '-zz').join(' '));
  const error = page.getByTestId('list-error');
  await expect(error).toHaveText(
    'This search is too complex. Use fewer terms.',
  );
  await expect(page.getByRole('alert').filter({ has: error })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

  await search(page, Array.from({ length: 499 }, () => '-zz').join(' '));
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
  await expect(error).toHaveCount(0);

  await search(page, '');
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
  await expect(error).toHaveCount(0);
});

test('counts copies, not folders, in the location marker', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, writeDuplicateArchive(tempDir));
  await waitForIndex(page);

  const marker = rowAt(page, 0).getByTestId('row-locations');
  await expect(marker).toHaveText('2 copies');
  await expect(marker).not.toHaveAttribute('title');
});

test('keeps the copies beside a long subject', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await openViaInput(page, writeLongSubjectCopyArchive(tempDir));
  await waitForIndex(page);

  const shared = rowBySubject(page, LONG_SUBJECT);
  const copies = shared.getByTestId('row-locations');
  await expect(shared.getByTestId('row-locations-short')).toBeHidden();
  await expect(shared).toHaveAccessibleName(
    new RegExp(` ${LONG_SUBJECT} 2 copies \\d`),
  );
  expect(
    await shared
      .getByTestId('row-subject')
      .evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  await expectInside(copies, shared);
  const [copiesEdges, subjectEdges, rowEdges] = await Promise.all([
    boxOf(copies, 'the copies'),
    boxOf(shared.getByTestId('row-subject'), 'the subject'),
    boxOf(shared, 'the row'),
  ]);
  expect(copiesEdges.x).toBeGreaterThanOrEqual(
    subjectEdges.x + subjectEdges.width,
  );
  expect(copiesEdges.x + copiesEdges.width).toBeLessThanOrEqual(
    rowEdges.x + rowEdges.width,
  );
});

test('keeps the clear button of a long folder name visible', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, writeLongFolderNameArchive(tempDir));
  await waitForIndex(page);

  await folderRow(page, LONG_FOLDER_NAME).click();
  await expect(page.getByTestId('search-scope')).toHaveText(LONG_FOLDER_NAME);
  const [clearBox, inputBox] = await Promise.all([
    boxOf(
      control(page.getByRole('search'), 'clearScope'),
      'the scope clear button',
    ),
    boxOf(searchInput(page), 'the search input'),
  ]);
  expect(clearBox.x + clearBox.width).toBeLessThanOrEqual(inputBox.x);
});

test('returns focus to the search box after searching all folders', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await folderRow(page, 'Archiv').click();
  await search(page, 'Stromrechnung');
  await control(page.getByTestId('list-pane'), 'searchAllFolders').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(searchInput(page)).toBeFocused();
});

async function expectOutline(target: Locator, color: string): Promise<void> {
  await expect(target).toHaveCSS('outline-style', 'solid');
  await expect(target).toHaveCSS('outline-width', '2px');
  await expect(target).toHaveCSS('outline-color', color);
}

test('outlines the selected row and folder while they are not focused', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await rowAt(page, 0).click();
  await searchInput(page).focus();
  await expectOutline(rowAt(page, 0), 'rgb(89, 99, 110)');
  await page.getByTestId('message-list').focus();
  await expectOutline(rowAt(page, 0), 'rgb(9, 105, 218)');

  const inbox = folderItem(page, 'Inbox');
  await folderRow(page, 'Inbox').click();
  await searchInput(page).focus();
  await expectOutline(folderRow(page, 'Inbox'), 'rgb(89, 99, 110)');
  // The focus ring shows for keyboard focus only.
  for (let presses = 0; presses < 10; presses++) {
    await page.keyboard.press('Tab');
    if (await inbox.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(inbox).toBeFocused();
  await expectOutline(folderRow(page, 'Inbox'), 'rgb(9, 105, 218)');
});

test('moves focus to the collapsed folder', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await folderRow(page, 'Inbox').click();
  await folderRow(page, 'Local Folders').getByTestId('folder-toggle').click();
  await expect(folderItem(page, 'Local Folders')).toBeFocused();
});

test('ignores tree keys with modifiers', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await folderRow(page, 'Local Folders').click();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(folderItem(page, 'Local Folders')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
});

test('finds a folder by typing its name', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await folderRow(page, 'Mail').click();
  await page.keyboard.type('i');
  await expect(folderItem(page, 'Inbox')).toBeFocused();
  await expect(folderItem(page, 'Inbox')).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Past the reset time, the next keys start a new name.
  await page.clock.fastForward(TYPE_AHEAD_RESET_MS + 1);
  await page.keyboard.type('lo');
  await expect(folderItem(page, 'Local Folders')).toBeFocused();

  await page.keyboard.press('/');
  await expect(searchInput(page)).toBeFocused();
});

test('keeps ? for the shortcut sheet in the folder tree', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(
    page,
    writeLargeMailboxArchive(
      mkdtempSync(join(tempDir, 'question-')),
      QUESTION_FOLDER,
      1,
    ),
  );
  await waitForIndex(page);

  await page.getByTestId('folder-select').first().click();
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcuts-dialog')).toHaveJSProperty(
    'open',
    true,
  );
  await expect(folderItem(page, QUESTION_FOLDER)).toHaveAttribute(
    'aria-selected',
    'false',
  );
});

test('announces the result count after a search', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const status = page.getByTestId('list-announcement');

  await search(page, 'Stromrechnung');
  await expect(status).toHaveText('2 messages');
  await search(page, 'zzzz');
  await expect(status).toHaveText('No messages match this search.');
});

test('shows the empty text of the filter on screen', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await folderRow(page, 'Archiv').click();
  await search(page, 'Stromrechnung');
  const empty = page.getByTestId('list-empty');
  await expect(empty).toHaveText('No messages match this search in Archiv.');
  await page.evaluate(() => {
    const texts: string[] = [];
    const observer = new MutationObserver(() => {
      const text = document.querySelector(
        '[data-testid="list-empty"]',
      )?.textContent;
      if (text) texts.push(text);
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    (window as unknown as { __emptyTexts: string[] }).__emptyTexts = texts;
  });
  await control(page.getByTestId('list-pane'), 'searchAllFolders').click();
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  const seen = await page.evaluate(
    () => (window as unknown as { __emptyTexts: string[] }).__emptyTexts,
  );
  expect(seen).not.toContain('No messages match this search.');
});

// Records every aria-busy value the pane takes, so a short busy phase cannot be missed.
async function recordBusy(page: Page): Promise<void> {
  await page.getByTestId('message-pane').evaluate((pane) => {
    const seen = [pane.getAttribute('aria-busy')];
    pane.dataset.busyLog = seen.join(',');
    new MutationObserver(() => {
      seen.push(pane.getAttribute('aria-busy'));
      pane.dataset.busyLog = seen.join(',');
    }).observe(pane, { attributes: true, attributeFilter: ['aria-busy'] });
  });
}

const busyLog = async (page: Page) =>
  (await page.getByTestId('message-pane').getAttribute('data-busy-log')) ?? '';

test('sets the direction of each row from its text', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, writeReaderEdgeArchive(tempDir));
  await waitForIndex(page);

  const rtlRow = rowBySubject(page, READER_EDGE_SUBJECTS.rtl);
  const sender = rtlRow.getByTestId('row-sender');
  await expect(sender).toHaveText(RTL_SENDER);
  for (const cell of [sender, rtlRow.getByTestId('row-subject')]) {
    await expect(cell).toHaveAttribute('dir', 'auto');
    await expect(cell).toHaveCSS('direction', 'rtl');
  }
  const longSubject = rowBySubject(
    page,
    READER_EDGE_SUBJECTS.rtlLong,
  ).getByTestId('row-subject');
  await expect(longSubject).toHaveCSS('direction', 'rtl');
  await expect(longSubject).toHaveCSS('text-overflow', 'ellipsis');
  expect(
    await longSubject.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await expect(
    rowBySubject(page, READER_EDGE_SUBJECTS.links).getByTestId('row-subject'),
  ).toHaveCSS('direction', 'ltr');
});

test('shows Searching in place of the old count while a query is in flight', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const pane = page.getByTestId('message-pane');
  await pane.evaluate((element) => {
    const summary = () =>
      element
        .querySelector(
          '[data-testid="message-count"], [data-testid="list-searching"]',
        )
        ?.textContent?.trim() ?? '';
    const seen = [summary()];
    const dimmed: boolean[] = [];
    const record = () => {
      const text = summary();
      if (text !== seen[seen.length - 1]) seen.push(text);
      dimmed.push(element.getAttribute('data-searching') === 'true');
      element.dataset.seen = JSON.stringify({ seen, dimmed });
    };
    new MutationObserver(record).observe(element, {
      attributeFilter: ['data-searching'],
      childList: true,
      characterData: true,
      subtree: true,
    });
  });

  await search(page, 'Stromrechnung');

  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(pane).toHaveAttribute('aria-busy', 'false');
  const { seen, dimmed } = JSON.parse(
    (await pane.getAttribute('data-seen')) ?? '{}',
  ) as { seen: string[]; dimmed: boolean[] };
  expect(seen).toEqual([READER_CASES_COUNT_TEXT, 'Searching…', '2 messages']);
  expect(dimmed).toContain(true);
  await expect(pane).not.toHaveAttribute('data-searching', 'true');
  await expect(page.getByTestId('list-searching')).toHaveCount(0);
});

test('marks the list busy while a search and a folder click load', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const pane = page.getByTestId('message-pane');
  await expect(pane).toHaveAttribute('aria-busy', 'false');
  await recordBusy(page);

  await search(page, 'Stromrechnung');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(pane).toHaveAttribute('aria-busy', 'false');
  expect(await busyLog(page)).toBe('false,true,false');

  await folderRow(page, 'Bulk').click();
  await expect(pane).toHaveAttribute('aria-busy', 'false');
  expect(await busyLog(page)).toBe('false,true,false,true,false');
});
