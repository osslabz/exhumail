import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Download, Page } from '@playwright/test';
import { mboxReader } from '../../src/core/readers/mbox/mboxReader';
import type { MailboxReader } from '../../src/core/readers/types';
import { tbbReader } from '../../src/core/readers/tbb/tbbReader';
import {
  FIXTURE_DIRS,
  folderRow,
  openViaInput,
  waitForIndex,
} from './archiveFixtures';
import { collectCspViolations } from './cspViolations';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import { writeProblemArchive } from './generatedArchives';
import { defined } from '../unit/helpers/defined';

skipFileOriginOutsideChromium();

test.use({ viewport: { width: 1600, height: 900 } });

const READER_INBOX = join(
  FIXTURE_DIRS.readerCases,
  'Mail',
  'Local Folders',
  'Inbox',
);
const KUNDEN_BASE = join(
  FIXTURE_DIRS.thebat,
  'info@example.org',
  'Inbox',
  'Kunden',
  'MESSAGES.v20180429-1a2b3c4d.tbb',
);

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

async function firstMessageWith(
  reader: MailboxReader,
  file: string,
  marker: string,
): Promise<Buffer> {
  const source = new Blob([readFileSync(file)]);
  for await (const { bytes } of reader.read(source)) {
    const message = Buffer.from(bytes);
    if (message.includes(marker)) return message;
  }
  throw new Error(`No message with ${marker} in ${file}`);
}

async function downloadMessage(
  page: Page,
): Promise<{ download: Download; bytes: Buffer }> {
  const downloading = page.waitForEvent('download');
  await page.getByTestId('download-eml').click();
  const download = await downloading;
  return { download, bytes: readFileSync(await download.path()) };
}

test('downloads the open message as eml', async ({
  page,
  appUrl,
  browserName,
}) => {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await rowBySubject(page, 'Plain text note').click();
  await expect(page.getByTestId('header-subject')).toHaveText(
    'Plain text note',
  );

  const { download, bytes } = await downloadMessage(page);

  await expect(page.getByTestId('download-eml')).toHaveAttribute(
    'download',
    'Plain text note.eml',
  );
  // WebKit replaces spaces in the suggested name.
  expect(download.suggestedFilename()).toBe(
    browserName === 'webkit' ? 'Plain_text_note.eml' : 'Plain text note.eml',
  );
  const stored = await firstMessageWith(
    mboxReader,
    READER_INBOX,
    'Subject: Plain text note',
  );
  const unescaped = Buffer.from(
    stored.toString('latin1').replaceAll('\n>From ', '\nFrom '),
    'latin1',
  );
  expect(bytes.equals(unescaped)).toBe(true);
  expect(bytes.toString()).toContain('\nFrom the archive\n');
  expect(await violations()).toEqual([]);
});

test('downloads a The Bat! message as stored', async ({ page, appUrl }) => {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thebat);
  await waitForIndex(page);
  await folderRow(page, 'Kunden').click();
  await page.getByTestId('message-row').first().click();
  await expect(page.getByTestId('header-subject')).toBeVisible();

  const { bytes } = await downloadMessage(page);

  const stored = await firstMessageWith(tbbReader, KUNDEN_BASE, '');
  expect(bytes.equals(stored)).toBe(true);
  expect(bytes.includes('\r\n')).toBe(true);
  expect(await violations()).toEqual([]);
});

test('offers the download for a message that failed to parse', async ({
  page,
  appUrl,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-export-'));
  try {
    const violations = await collectCspViolations(page);
    await page.goto(appUrl);
    await openViaInput(page, writeProblemArchive(tempDir));
    await waitForIndex(page);
    await rowBySubject(page, '(no subject)').click();
    await expect(page.getByTestId('reader-error')).toBeVisible();

    await expect(page.getByTestId('download-eml')).toHaveCount(1);
    const { download, bytes } = await downloadMessage(page);

    expect(download.suggestedFilename()).toBe('message.eml');
    expect(bytes.toString()).toContain('X-Pad: ');
    expect(await violations()).toEqual([]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('sits left of the Source button', async ({ page, appUrl }) => {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await rowBySubject(page, 'Plain text note').click();
  await expect(page.getByTestId('download-eml')).toBeVisible();

  const link = await page.getByTestId('download-eml').boundingBox();
  const toggle = await page.getByTestId('toggle-source').boundingBox();

  expect(link).not.toBeNull();
  expect(toggle).not.toBeNull();
  const linkBox = defined(link, 'a box for the eml link');
  const toggleBox = defined(toggle, 'a box for the source toggle');
  expect(linkBox.x + linkBox.width).toBeLessThanOrEqual(toggleBox.x);
  expect(
    Math.abs(
      linkBox.y + linkBox.height / 2 - (toggleBox.y + toggleBox.height / 2),
    ),
  ).toBeLessThan(linkBox.height);
  expect(await violations()).toEqual([]);
});
