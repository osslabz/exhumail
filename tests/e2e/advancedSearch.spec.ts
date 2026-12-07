import type { Page } from '@playwright/test';
import {
  FIXTURE_NOW,
  folderItem,
  openReaderCases,
} from './helpers/archiveFixtures';
import { READER_CASES_COUNT_TEXT } from './helpers/readerCases';
import { collectCspViolations } from './helpers/cspViolations';
import { expect, test } from './helpers/fixtures';
import { rowAt, searchInput } from './helpers/messageList';
import { boxOf } from './helpers/boxes';
import { control } from './helpers/controls';

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

const ARCHIV = 'Mail/Local Folders/Inbox/Archiv';

const panel = (page: Page) => page.getByTestId('advanced-search');
const toggle = (page: Page) => control(page, 'advancedSearchToggle');

async function openPanel(page: Page): Promise<void> {
  await toggle(page).click();
  await expect(panel(page)).toBeVisible();
}

test('opens from the search box and closes with Escape', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await expect(toggle(page)).toHaveAttribute('aria-label', 'Search options');
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  await toggle(page).click();

  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveAttribute('role', 'dialog');
  await expect(panel(page)).toHaveAttribute('aria-label', 'Search options');
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(control(page, 'advFrom')).toBeFocused();

  await page.keyboard.press('Escape');

  await expect(panel(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(searchInput(page)).toBeFocused();
});

test('says whether the search options are open', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const options = control(page, 'advancedSearchToggle');
  await expect(options).toHaveAttribute('aria-expanded', 'false');

  await options.click();
  await expect(options).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Escape');
  await expect(options).toHaveAttribute('aria-expanded', 'false');
  await expect(searchInput(page)).toBeFocused();
});

test('labels every field', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  const labelled: [string, string][] = [
    ['adv-from', 'From'],
    ['adv-to', 'To'],
    ['adv-subject', 'Subject'],
    ['adv-words', 'Has the words'],
    ['adv-exclude', 'Does not have'],
    ['adv-date-from', 'Date from'],
    ['adv-date-to', 'Date to'],
    ['adv-folder', 'Search in'],
    ['adv-attachment', 'with attachments'],
    ['adv-unread', 'unread'],
    ['adv-flagged', 'flagged'],
    ['adv-deleted', 'deleted'],
  ];
  for (const [id, label] of labelled) {
    await expect(
      panel(page).getByLabel(label, { exact: true }),
      id,
    ).toHaveAttribute('data-testid', id);
  }
  await expect(
    panel(page).getByRole('group', { name: 'Only messages' }),
  ).toBeVisible();
  await expect(page.getByTestId('adv-query')).toHaveAccessibleName('Query');
});

test('builds the query from the form and searches live', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await control(page, 'advFrom').fill('ada');
  await control(page, 'advAttachment').check();
  await control(page, 'advDateFrom').fill('2020-03-01');
  await control(page, 'advDateTo').fill('2020-03-10');

  const text = 'from:ada after:2020-03-01 before:2020-03-11 has:attachment';
  await expect(searchInput(page)).toHaveValue(text);
  await expect(page.getByTestId('adv-query')).toHaveText(text);
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  await expect(rowAt(page, 0).getByTestId('row-subject')).toHaveText(
    'HTML showcase',
  );
  await expect(panel(page)).toBeVisible();
});

test('searches as soon as a checkbox is the only change', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await control(page, 'advAttachment').check();

  await expect(searchInput(page)).toHaveValue('has:attachment');
  await expect(page.getByTestId('adv-query')).toHaveText('has:attachment');
});

test('fills the form from the typed query', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await searchInput(page).fill('from:carol -bulk is:flagged');
  await openPanel(page);

  await expect(control(page, 'advFrom')).toHaveValue('carol');
  await expect(control(page, 'advExclude')).toHaveValue('bulk');
  await expect(control(page, 'advFlagged')).toBeChecked();
  await expect(control(page, 'advWords')).toHaveValue('');
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
});

test('keeps unrepresentable terms in Has the words', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await searchInput(page).fill('from:ada OR from:carol text');
  await openPanel(page);

  await expect(control(page, 'advFrom')).toHaveValue('');
  await expect(control(page, 'advWords')).toHaveValue(
    'from:ada OR from:carol text',
  );

  await control(page, 'advSubject').fill('Shared');

  await expect(searchInput(page)).toHaveValue(
    'subject:Shared from:ada OR from:carol text',
  );
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
});

test('follows edits of the search box while open', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await control(page, 'advFrom').fill('ada');

  await searchInput(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' to:bob');

  await expect(control(page, 'advTo')).toHaveValue('bob');
  await expect(control(page, 'advFrom')).toHaveValue('ada');
  await expect(panel(page)).toBeVisible();
});

test('keeps quotes, spaces, colons and umlauts in every field', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await control(page, 'advFrom').fill('a"b c:d');
  await control(page, 'advTo').fill('Müller');
  await control(page, 'advSubject').fill('Müller Büro');
  await expect(searchInput(page)).toHaveValue(
    'from:"ab c:d" to:Müller subject:"Müller Büro"',
  );

  await page.keyboard.press('Escape');
  await openPanel(page);

  await expect(control(page, 'advFrom')).toHaveValue('ab c:d');
  await expect(control(page, 'advTo')).toHaveValue('Müller');
  await expect(control(page, 'advSubject')).toHaveValue('Müller Büro');
  await expect(control(page, 'advWords')).toHaveValue('');
});

const words = (count: number) =>
  Array.from({ length: count }, () => 'w').join(' ');

test('runs a query of 499 terms', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await control(page, 'advWords').fill(words(499));

  await expect(page.getByTestId('adv-too-many')).toHaveCount(0);
  await expect(searchInput(page)).toHaveValue(words(499));
  await expect(control(page, 'advSearch')).toBeEnabled();
  await expect(page.getByTestId('adv-count')).toHaveText('No messages');
  await expect(page.getByTestId('list-error')).toHaveCount(0);
});

test('does not build a query of 500 terms or more', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await control(page, 'advFrom').fill('ada');
  await expect(searchInput(page)).toHaveValue('from:ada');

  await control(page, 'advWords').fill(words(499));
  await control(page, 'advWords').fill(words(500));

  await expect(page.getByTestId('adv-too-many')).toHaveText(
    'Too many search terms. Remove some to search.',
  );
  await expect(searchInput(page)).toHaveValue('from:ada');

  await control(page, 'advWords').fill('w');

  await expect(page.getByTestId('adv-too-many')).toHaveCount(0);
  await expect(searchInput(page)).toHaveValue('from:ada w');
});

test('keeps the panel open while the form has too many terms', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await control(page, 'advFrom').fill('ada');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await control(page, 'advWords').fill(words(500));

  await expect(control(page, 'advSearch')).toBeDisabled();
  await control(page, 'advWords').press('Enter');

  await expect(panel(page)).toBeVisible();
  await expect(page.getByTestId('adv-too-many')).toBeVisible();
  await expect(control(page, 'advWords')).toBeFocused();
  await expect(searchInput(page)).toHaveValue('from:ada');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await control(page, 'advWords').fill('');

  await expect(control(page, 'advSearch')).toBeEnabled();
});

test('shows the live result count next to the query', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await expect(page.getByTestId('adv-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );

  await control(page, 'advFrom').fill('ada');

  await expect(page.getByTestId('adv-count')).toHaveText('2 messages');
});

test('blanks the result count while the new query is in flight', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await expect(page.getByTestId('adv-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
  await page.getByTestId('adv-count').evaluate((count) => {
    const seen = [count.textContent];
    count.dataset.seen = JSON.stringify(seen);
    new MutationObserver(() => {
      seen.push(count.textContent);
      count.dataset.seen = JSON.stringify(seen);
    }).observe(count, { childList: true, characterData: true, subtree: true });
  });

  await control(page, 'advFrom').fill('ada');

  await expect(page.getByTestId('adv-count')).toHaveText('2 messages');
  const seen = await page.getByTestId('adv-count').getAttribute('data-seen');
  expect(JSON.parse(seen ?? '[]')).toEqual([
    READER_CASES_COUNT_TEXT,
    '',
    '2 messages',
  ]);
});

test('keeps the results visible below the search options', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  const options = await boxOf(panel(page), 'the search options');
  const list = await boxOf(page.getByTestId('message-pane'), 'the list');
  expect(options.y + options.height).toBeLessThanOrEqual(list.y + 1);
  await expect(page.getByTestId('message-list')).toBeVisible();
  const close = await boxOf(control(page, 'closeArchive'), 'the close button');
  const box = await boxOf(page.getByTestId('search-box'), 'the search box');
  expect(
    Math.abs(close.y + close.height / 2 - (box.y + box.height / 2)),
  ).toBeLessThanOrEqual(1);

  await control(page, 'advSubject').fill('showcase');

  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  await expect(panel(page)).toBeVisible();
});

test('keeps Search in view on a laptop screen', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await openPanel(page);

  await expect(control(page, 'advSearch')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('adv-count')).toBeInViewport({ ratio: 1 });
});

test('shows search warnings above the search options', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await searchInput(page).fill('(showcase');
  await expect(page.getByTestId('search-warning')).toHaveText(
    'Unmatched parenthesis: (',
  );

  await openPanel(page);

  const warnings = await boxOf(
    page.getByTestId('search-warnings'),
    'the warnings',
  );
  const options = await boxOf(panel(page), 'the search options');
  expect(warnings.y + warnings.height).toBeLessThanOrEqual(options.y);
});

test('keeps the panel in the page while closed', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await expect(toggle(page)).toHaveAttribute(
    'aria-controls',
    'advanced-search',
  );
  await expect(page.locator('#advanced-search')).toHaveCount(1);
  await expect(panel(page)).toBeHidden();
});

test('closes with Escape from the search input', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await searchInput(page).click();
  await page.keyboard.press('Escape');

  await expect(panel(page)).toBeHidden();
  await expect(searchInput(page)).toBeFocused();
});

test('closes with Escape from the toggle', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await toggle(page).focus();
  await page.keyboard.press('Escape');

  await expect(panel(page)).toBeHidden();
  await expect(searchInput(page)).toBeFocused();
});

test('stays open when the search input is clicked', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await searchInput(page).click();

  await expect(panel(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
});

test('sets the folder scope from Search in', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await control(page, 'advFolder').selectOption(ARCHIV);

  await expect(page.getByTestId('search-scope')).toHaveText('Archiv');
  await expect(folderItem(page, 'Archiv')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await control(page, 'advFolder').selectOption('');

  await expect(page.getByTestId('search-scope')).toHaveText('All folders');
});

test('lists the folders in tree order with display labels', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  const options = control(page, 'advFolder').locator('option');
  await expect(options).toHaveText([
    'All folders',
    'Mail',
    'Mail / Local Folders',
    'Mail / Local Folders / Bulk',
    'Mail / Local Folders / Inbox',
    'Mail / Local Folders / Inbox / Archiv',
  ]);
  await expect(options.first()).toHaveAttribute('value', '');
  await expect(options.last()).toHaveAttribute('value', ARCHIV);
});

test('Search closes the panel and focuses the list', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await control(page, 'advFrom').fill('ada');
  await control(page, 'advSearch').click();

  await expect(panel(page)).toBeHidden();
  await expect(page.getByTestId('message-list')).toBeFocused();
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
});

test('Enter in a field searches and focuses the list', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await control(page, 'advFrom').fill('ada');
  await page.keyboard.press('Enter');

  await expect(panel(page)).toBeHidden();
  await expect(page.getByTestId('message-list')).toBeFocused();
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
});

test('Clear empties the form and the query', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await control(page, 'advFrom').fill('ada');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await control(page, 'advClear').click();

  await expect(control(page, 'advFrom')).toHaveValue('');
  await expect(searchInput(page)).toHaveValue('');
  await expect(page.getByTestId('adv-query')).toHaveText('(empty)');
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
});

test('closes on a click outside', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await page.getByTestId('status-bar').click({ position: { x: 4, y: 4 } });

  await expect(panel(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(searchInput(page)).not.toBeFocused();
  await expect(page.locator('#advanced-search')).toHaveCount(1);
});

test('the panel causes no CSP violations', async ({ page, appUrl }) => {
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await control(page, 'advFrom').fill('ada');
  await control(page, 'advDateFrom').fill('2020-03-01');
  await control(page, 'advSearch').click();

  expect(await violations()).toEqual([]);
});
