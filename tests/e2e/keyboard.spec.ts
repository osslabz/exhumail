import type { Page } from '@playwright/test';
import { FIXTURE_NOW, openReaderCases } from './helpers/archiveFixtures';
import { expect, test } from './helpers/fixtures';
import { rowAt, searchInput } from './helpers/messageList';
import { control, type ControlName } from './helpers/controls';

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

const list = (page: Page) => page.getByTestId('message-list');
const dialog = (page: Page) => page.getByTestId('shortcuts-dialog');
const emptyList = (page: Page) => page.getByRole('group', { name: 'Messages' });

async function expectSubject(page: Page, subject: string): Promise<void> {
  await expect(page.getByTestId('header-subject')).toHaveText(subject);
}

const activeTestId = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute('data-testid'));

test('focuses the search with / and Ctrl or Cmd+K', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await page.getByTestId('message-count').click();
  await page.keyboard.press('/');
  await expect(searchInput(page)).toBeFocused();
  await expect(searchInput(page)).toHaveValue('');

  await page.keyboard.type('abc');
  await page.keyboard.press('Escape');
  await expect(emptyList(page)).toBeFocused();

  await page.keyboard.press('ControlOrMeta+k');
  await expect(searchInput(page)).toBeFocused();
  expect(
    await searchInput(page).evaluate((input: HTMLInputElement) => [
      input.selectionStart,
      input.selectionEnd,
    ]),
  ).toEqual([0, 3]);
});

test('moves to the empty list with Escape after a search that finds nothing', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await page.getByTestId('message-count').click();
  await page.keyboard.press('/');
  await page.keyboard.type('abc');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('message-count')).toHaveText('No messages');
  await expect(emptyList(page)).toBeFocused();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(false);
});

test('moves to the list with Escape after a search that finds messages', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await page.keyboard.press('/');
  await page.keyboard.type('Stromrechnung');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(page.getByRole('listbox', { name: 'Messages' })).toBeFocused();
});

test('moves to the list with Escape when the list was empty before', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, {
    now: FIXTURE_NOW,
    controlTimers: true,
  });
  await page.keyboard.press('/');
  await page.keyboard.type('zzzz');
  await expect(page.getByTestId('message-count')).toHaveText('No messages');
  // Held timers keep the debounce from searching before Escape, which would skip the handover.
  await page.clock.pauseAt(new Date('2020-03-14T00:00:00Z'));
  await searchInput(page).fill('Stromrechnung');
  // The empty list takes focus first, then gives it to the listbox that replaces it.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await expect(page.getByRole('listbox', { name: 'Messages' })).toBeFocused();
  await page.clock.resume();
});

for (const key of ['Escape', 'ArrowDown']) {
  test(`runs the typed search when ${key} leaves the box`, async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl, {
      now: FIXTURE_NOW,
      controlTimers: true,
    });
    await page.clock.pauseAt(new Date('2020-03-14T00:00:00Z'));
    await searchInput(page).focus();
    await page.keyboard.type('Stromrechnung');
    await page.keyboard.press(key);
    // Timers are held, so only an immediate search can change the count.
    await expect(page.getByTestId('message-count')).toHaveText('2 messages');
    await page.clock.resume();
  });
}

for (const [place, target] of [
  ['a control of the message', (page: Page) => control(page, 'toggleSource')],
  ['the reading pane', (page: Page) => page.getByTestId('reader-pane')],
] as const) {
  test(`moves focus from ${place} to the empty list when a search clears the message`, async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl, {
      now: FIXTURE_NOW,
      controlTimers: true,
    });
    await page
      .getByTestId('message-row')
      .filter({ hasText: 'Plain text note' })
      .click();
    await expectSubject(page, 'Plain text note');
    await page.clock.pauseAt(new Date('2020-03-14T00:00:00Z'));
    await searchInput(page).focus();
    await page.keyboard.type('zzzz');
    // Timers are held, so the search runs only once focus is in the reader.
    await target(page).focus();
    await page.clock.resume();

    await expect(page.getByTestId('message-count')).toHaveText('No messages');
    await expect(page.getByTestId('reader-placeholder')).toBeVisible();
    await expect(emptyList(page)).toBeFocused();
  });
}

test('moves through messages with j and k, and the reader follows', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await rowAt(page, 0).click();
  await page.keyboard.press('j');
  await expect(rowAt(page, 1)).toHaveAttribute('aria-selected', 'true');
  const id = await rowAt(page, 1).getAttribute('data-message-id');
  await expect(list(page)).toHaveAttribute(
    'aria-activedescendant',
    `message-row-${id}`,
  );
  await expectSubject(page, 'Plain text note');

  await page.keyboard.press('k');
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');
  await expectSubject(page, 'Shared message');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expectSubject(page, 'HTML showcase');

  await page.keyboard.press('End');
  await expectSubject(page, 'Bulk message 0001');
  await page.keyboard.press('Home');
  await expectSubject(page, 'Shared message');
  await expect(list(page)).toBeFocused();
});

test('reads a message with Enter or o and returns with Esc or u', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await rowAt(page, 1).click();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('reader-pane')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(list(page)).toBeFocused();
  await expect(rowAt(page, 1)).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('o');
  await expect(page.getByTestId('reader-pane')).toBeFocused();
  await page.keyboard.press('j');
  await expect(rowAt(page, 2)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('reader-pane')).toBeFocused();

  await page.keyboard.press('u');
  await expect(list(page)).toBeFocused();
});

test('moves through messages with j and k from a checkbox or a button', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await rowAt(page, 0).click();
  await expectSubject(page, 'Shared message');

  await control(page, 'showDeleted').focus();
  await page.keyboard.press('j');
  await expect(rowAt(page, 1)).toHaveAttribute('aria-selected', 'true');
  await expect(control(page, 'showDeleted')).toBeFocused();
  await expectSubject(page, 'Plain text note');

  await control(page, 'sortDateOldestFirst').focus();
  await page.keyboard.press('k');
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');
  await expect(control(page, 'sortDateOldestFirst')).toBeFocused();
  await expectSubject(page, 'Shared message');
});

test('moves focus from a control of the message to the reading pane with j and k', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await rowAt(page, 0).click();
  await expectSubject(page, 'Shared message');

  await control(page, 'toggleSource').focus();
  await page.keyboard.press('j');
  await expect(rowAt(page, 1)).toHaveAttribute('aria-selected', 'true');
  await expectSubject(page, 'Plain text note');
  await expect(page.getByTestId('reader-pane')).toBeFocused();

  await control(page, 'toggleSource').focus();
  await page.keyboard.press('k');
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');
  await expectSubject(page, 'Shared message');
  await expect(page.getByTestId('reader-pane')).toBeFocused();
});

test('moves from the search box into the list', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await searchInput(page).focus();
  await page.keyboard.press('ArrowDown');

  await expect(list(page)).toBeFocused();
});

test('keeps keys for the input method while composing', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await searchInput(page).focus();

  await searchInput(page).evaluate((input) => {
    for (const key of ['ArrowDown', 'Escape']) {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
  });
  await expect(searchInput(page)).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(list(page)).toBeFocused();
});

test('ignores shortcuts while typing', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, {
    now: FIXTURE_NOW,
    controlTimers: true,
  });
  await rowAt(page, 1).click();
  await expectSubject(page, 'Plain text note');

  // Held timers keep the search for the typed text, which finds nothing, from clearing the reader.
  await page.clock.pauseAt(new Date('2020-03-14T00:00:00Z'));
  await searchInput(page).focus();
  await page.keyboard.type('j?/o');

  await expect(searchInput(page)).toHaveValue('j?/o');
  await expect(dialog(page)).toHaveJSProperty('open', false);
  await expect(searchInput(page)).toBeFocused();
  await expect(rowAt(page, 1)).toHaveAttribute('aria-selected', 'true');
  await expectSubject(page, 'Plain text note');
  await page.clock.resume();
});

test('ignores shortcuts in the search options', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await rowAt(page, 1).click();
  await expectSubject(page, 'Plain text note');

  await control(page, 'advancedSearchToggle').click();
  await expect(control(page, 'advFrom')).toBeFocused();
  await page.keyboard.type('j?o');

  await expect(control(page, 'advFrom')).toHaveValue('j?o');
  await expect(dialog(page)).toHaveJSProperty('open', false);
  await expect(control(page, 'advFrom')).toBeFocused();

  await control(page, 'advFolder').focus();
  await page.keyboard.press('?');
  await expect(dialog(page)).toHaveJSProperty('open', false);
});

test('moves between panes with Tab', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await rowAt(page, 1).click();
  await expectSubject(page, 'Plain text note');

  await page.locator('[role="treeitem"][aria-selected="true"]').focus();
  const visited: (string | null | undefined)[] = [];
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press('Tab');
    visited.push(await activeTestId(page));
  }

  expect(visited).toEqual([
    'splitter-folders',
    'show-deleted',
    'sort-sender',
    'sort-subject',
    'sort-date',
    'message-list',
    'splitter-list',
    'reader-pane',
  ]);
});

test('shows the shortcut sheet with ?', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });

  await list(page).focus();
  await page.keyboard.press('?');
  await expect(dialog(page)).toHaveJSProperty('open', true);
  await expect(dialog(page).getByTestId('shortcut-row')).toHaveCount(8);
  await expect(dialog(page).getByTestId('shortcut-row').first()).toContainText(
    'Search mail',
  );
  await expect(dialog(page).getByTestId('shortcut-frame-note')).toHaveText(
    'Keys typed inside a message body stay there. Press Tab or click outside the message to use these keys again.',
  );

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveJSProperty('open', false);
  await expect(list(page)).toBeFocused();

  await control(page, 'openShortcuts').click();
  await expect(dialog(page)).toHaveJSProperty('open', true);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(dialog(page)).toHaveJSProperty('open', false);
  await expect(control(page, 'openShortcuts')).toBeFocused();
});

test('keeps the page inert behind the sheet', async ({ page, appUrl }) => {
  await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
  await rowAt(page, 0).click();
  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');

  await control(page, 'openShortcuts').click();
  await expect(dialog(page)).toHaveJSProperty('open', true);
  await page.keyboard.press('j');
  await page.keyboard.press('/');
  await page.keyboard.press('ControlOrMeta+k');
  await expect(dialog(page)).toHaveJSProperty('open', true);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveJSProperty('open', false);

  await expect(rowAt(page, 0)).toHaveAttribute('aria-selected', 'true');
  await expect(rowAt(page, 1)).toHaveAttribute('aria-selected', 'false');
  await expect(searchInput(page)).not.toBeFocused();
});

test.describe('when a pane collapses', () => {
  // A click on the toggle would move focus to the button, so the toggle is clicked from script.
  const toggle = (page: Page, key: ControlName) =>
    control(page, key).evaluate((button: HTMLElement) => button.click());

  test('moves focus from the folder pane to the list', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
    await page.locator('[role="treeitem"][aria-selected="true"]').focus();

    await toggle(page, 'toggleFolders');

    await expect(page.getByTestId('folders-pane')).toBeHidden();
    await expect(list(page)).toBeFocused();
  });

  test('moves focus from the reading pane to the list', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
    await page.getByTestId('reader-pane').focus();

    await toggle(page, 'toggleReader');

    await expect(page.getByTestId('reader-pane')).toBeHidden();
    await expect(list(page)).toBeFocused();
  });

  test('leaves focus alone when another pane collapses', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl, { now: FIXTURE_NOW });
    await list(page).focus();

    await toggle(page, 'toggleFolders');

    await expect(page.getByTestId('folders-pane')).toBeHidden();
    await expect(list(page)).toBeFocused();
  });
});
