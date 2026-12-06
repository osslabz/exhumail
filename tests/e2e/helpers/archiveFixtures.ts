import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { control } from './controls';

const fixtureDir = (name: string) =>
  fileURLToPath(new URL(`../../../fixtures/${name}`, import.meta.url));

export const FIXTURE_DIRS = {
  thunderbird: fixtureDir('thunderbird-profile'),
  thebat: fixtureDir('thebat-mail'),
  noArchive: fixtureDir('no-archive'),
  readerCases: fixtureDir('reader-cases'),
  mboxCases: fixtureDir('mbox-cases'),
} as const;

export const EXPECTED_OUTLINES: Record<'thunderbird' | 'thebat', string[]> = {
  thunderbird: [
    'thunderbird-profile',
    '  ImapMail',
    '    imap.example.org',
    '      INBOX',
    '      INBOX.v20160713-49736ce7',
    '  Mail',
    '    Local Folders',
    '      Inbox',
    '        Archiv',
    '        web.de',
    '      Unsent Messages',
  ],
  thebat: [
    'thebat-mail',
    '  catch@example.org',
    '    Inbox',
    '  info@example.org',
    '    Inbox',
    '      Kunden',
  ],
};

export async function openViaInput(page: Page, dir: string): Promise<void> {
  await page.getByTestId('folder-input').setInputFiles(dir);
}

export async function readFolderOutline(page: Page): Promise<string[]> {
  await page.getByTestId('folder-tree').waitFor();
  return page
    .getByTestId('folder')
    .evaluateAll((folders) =>
      folders.map(
        (folder) =>
          '  '.repeat(Number((folder as HTMLElement).dataset.depth)) +
          folder.querySelector('[data-testid="folder-name"]')?.textContent,
      ),
    );
}

// Indexing shares the machine with the other engines' workers.
const INDEX_TIMEOUT_MS = 30_000;

export async function waitForIndex(page: Page): Promise<void> {
  await expect(page.getByTestId('index-status')).toHaveText('Index complete.', {
    timeout: INDEX_TIMEOUT_MS,
  });
}

/** Messages fixtures/reader-cases lists with deleted ones hidden. */
export const READER_CASES_MESSAGES = 1204;
export const READER_CASES_COUNT_TEXT = `${READER_CASES_MESSAGES} messages`;

/** Noon on the day of the newest reader-cases message, so list dates read the same in every run. */
export const FIXTURE_NOW = new Date('2020-03-13T12:00:00Z');

/** Opens the file input on reader-cases in the current page and waits for the full index. */
export async function indexReaderCases(page: Page): Promise<void> {
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
}

export interface ReaderCasesOptions {
  /** Fixes the page clock at this time before the app loads. */
  now?: Date;
  /** Installs the clock at `now` instead, so a test can hold the app's timers with page.clock.pauseAt. */
  controlTimers?: boolean;
}

/** Goes to the app and indexes reader-cases; `now` fixes the page clock first. */
export async function openReaderCases(
  page: Page,
  appUrl: string,
  { now, controlTimers = false }: ReaderCasesOptions = {},
): Promise<void> {
  if (controlTimers) await page.clock.install({ time: now });
  else if (now) await page.clock.setFixedTime(now);
  await page.goto(appUrl);
  await indexReaderCases(page);
}

export async function openIndexDetails(page: Page): Promise<Locator> {
  await control(page, 'openIndexDetails').click();
  const dialog = page.getByTestId('index-details-dialog');
  await expect(dialog).toHaveJSProperty('open', true);
  return dialog;
}

export const folderItem = (page: Page, name: string) =>
  page.locator(
    `[data-testid="folder"]:has(> [data-testid="folder-select"] > [data-testid="folder-name"]:text-is("${name}"))`,
  );

export const folderRow = (page: Page, name: string) =>
  folderItem(page, name).locator(':scope > [data-testid="folder-select"]');

export const folderCount = (page: Page, name: string) =>
  folderRow(page, name).getByTestId('folder-count');
