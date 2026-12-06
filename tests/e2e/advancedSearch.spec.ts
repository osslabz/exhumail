import type { Locator, Page } from '@playwright/test';
import {
  FIXTURE_NOW,
  folderItem,
  openReaderCases,
  READER_CASES_COUNT_TEXT,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { defined } from '../shared/defined';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import { rowAt, searchInput } from './helpers/messageList';

skipFileOriginOutsideChromium();

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

const ARCHIV = 'Mail/Local Folders/Inbox/Archiv';

const panel = (page: Page) => page.getByTestId('advanced-search');
const toggle = (page: Page) => page.getByTestId('advanced-search-toggle');

async function boxOf(locator: Locator, what: string) {
  const box = await locator.boundingBox();
  expect(box, `a box for ${what}`).not.toBeNull();
  return defined(box, `a box for ${what}`);
}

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
  await expect(page.getByTestId('adv-from')).toBeFocused();

  await page.keyboard.press('Escape');

  await expect(panel(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(searchInput(page)).toBeFocused();
});

test('says whether the search options are open', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  const options = page.getByRole('button', {
    name: 'Search options',
    exact: true,
  });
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

  await page.getByTestId('adv-from').fill('ada');
  await page.getByTestId('adv-attachment').check();
  await page.getByTestId('adv-date-from').fill('2020-03-01');
  await page.getByTestId('adv-date-to').fill('2020-03-10');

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

  await page.getByTestId('adv-attachment').check();

  await expect(searchInput(page)).toHaveValue('has:attachment');
  await expect(page.getByTestId('adv-query')).toHaveText('has:attachment');
});

test('fills the form from the typed query', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await searchInput(page).fill('from:carol -bulk is:flagged');
  await openPanel(page);

  await expect(page.getByTestId('adv-from')).toHaveValue('carol');
  await expect(page.getByTestId('adv-exclude')).toHaveValue('bulk');
  await expect(page.getByTestId('adv-flagged')).toBeChecked();
  await expect(page.getByTestId('adv-words')).toHaveValue('');
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
});

test('keeps unrepresentable terms in Has the words', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await searchInput(page).fill('from:ada OR from:carol text');
  await openPanel(page);

  await expect(page.getByTestId('adv-from')).toHaveValue('');
  await expect(page.getByTestId('adv-words')).toHaveValue(
    'from:ada OR from:carol text',
  );

  await page.getByTestId('adv-subject').fill('Shared');

  await expect(searchInput(page)).toHaveValue(
    'subject:Shared from:ada OR from:carol text',
  );
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
});

test('follows edits of the search box while open', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await page.getByTestId('adv-from').fill('ada');

  await searchInput(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' to:bob');

  await expect(page.getByTestId('adv-to')).toHaveValue('bob');
  await expect(page.getByTestId('adv-from')).toHaveValue('ada');
  await expect(panel(page)).toBeVisible();
});

test('keeps quotes, spaces, colons and umlauts in every field', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await page.getByTestId('adv-from').fill('a"b c:d');
  await page.getByTestId('adv-to').fill('Müller');
  await page.getByTestId('adv-subject').fill('Müller Büro');
  await expect(searchInput(page)).toHaveValue(
    'from:"ab c:d" to:Müller subject:"Müller Büro"',
  );

  await page.keyboard.press('Escape');
  await openPanel(page);

  await expect(page.getByTestId('adv-from')).toHaveValue('ab c:d');
  await expect(page.getByTestId('adv-to')).toHaveValue('Müller');
  await expect(page.getByTestId('adv-subject')).toHaveValue('Müller Büro');
  await expect(page.getByTestId('adv-words')).toHaveValue('');
});

const words = (count: number) =>
  Array.from({ length: count }, () => 'w').join(' ');

test('runs a query of 499 terms', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  await page.getByTestId('adv-words').fill(words(499));

  await expect(page.getByTestId('adv-too-many')).toHaveCount(0);
  await expect(searchInput(page)).toHaveValue(words(499));
  await expect(page.getByTestId('adv-search')).toBeEnabled();
  await expect(page.getByTestId('adv-count')).toHaveText('No messages');
  await expect(page.getByTestId('list-error')).toHaveCount(0);
});

test('does not build a query of 500 terms or more', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await page.getByTestId('adv-from').fill('ada');
  await expect(searchInput(page)).toHaveValue('from:ada');

  await page.getByTestId('adv-words').fill(words(499));
  await page.getByTestId('adv-words').fill(words(500));

  await expect(page.getByTestId('adv-too-many')).toHaveText(
    'Too many search terms. Remove some to search.',
  );
  await expect(searchInput(page)).toHaveValue('from:ada');

  await page.getByTestId('adv-words').fill('w');

  await expect(page.getByTestId('adv-too-many')).toHaveCount(0);
  await expect(searchInput(page)).toHaveValue('from:ada w');
});

test('keeps the panel open while the form has too many terms', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await page.getByTestId('adv-from').fill('ada');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await page.getByTestId('adv-words').fill(words(500));

  await expect(page.getByTestId('adv-search')).toBeDisabled();
  await page.getByTestId('adv-words').press('Enter');

  await expect(panel(page)).toBeVisible();
  await expect(page.getByTestId('adv-too-many')).toBeVisible();
  await expect(page.getByTestId('adv-words')).toBeFocused();
  await expect(searchInput(page)).toHaveValue('from:ada');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await page.getByTestId('adv-words').fill('');

  await expect(page.getByTestId('adv-search')).toBeEnabled();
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

  await page.getByTestId('adv-from').fill('ada');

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

  await page.getByTestId('adv-from').fill('ada');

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
  const close = await boxOf(
    page.getByRole('button', { name: 'Close archive' }),
    'the close button',
  );
  const box = await boxOf(page.getByTestId('search-box'), 'the search box');
  expect(
    Math.abs(close.y + close.height / 2 - (box.y + box.height / 2)),
  ).toBeLessThanOrEqual(1);

  await page.getByTestId('adv-subject').fill('showcase');

  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  await expect(panel(page)).toBeVisible();
});

test('keeps Search in view on a laptop screen', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await openPanel(page);

  await expect(page.getByTestId('adv-search')).toBeInViewport({ ratio: 1 });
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

  await page.getByTestId('adv-folder').selectOption(ARCHIV);

  await expect(page.getByTestId('search-scope')).toHaveText('Archiv');
  await expect(folderItem(page, 'Archiv')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await page.getByTestId('adv-folder').selectOption('');

  await expect(page.getByTestId('search-scope')).toHaveText('All folders');
});

test('lists the folders in tree order with display labels', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);

  const options = page.getByTestId('adv-folder').locator('option');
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

  await page.getByTestId('adv-from').fill('ada');
  await page.getByTestId('adv-search').click();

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

  await page.getByTestId('adv-from').fill('ada');
  await page.keyboard.press('Enter');

  await expect(panel(page)).toBeHidden();
  await expect(page.getByTestId('message-list')).toBeFocused();
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
});

test('Clear empties the form and the query', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await openPanel(page);
  await page.getByTestId('adv-from').fill('ada');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await page.getByTestId('adv-clear').click();

  await expect(page.getByTestId('adv-from')).toHaveValue('');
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
  await page.getByTestId('adv-from').fill('ada');
  await page.getByTestId('adv-date-from').fill('2020-03-01');
  await page.getByTestId('adv-search').click();

  expect(await violations()).toEqual([]);
});
