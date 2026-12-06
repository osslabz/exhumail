import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  folderRow,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { expect, test } from './helpers/fixtures';
import { openMessage, searchInput } from './helpers/messageList';

const EAST_ASIAN_BODIES = [
  ['body shift_jis', '日本語'],
  ['body iso-2022-jp', '日本語'],
  ['body euc-kr', '한국어'],
  ['body gb2312', '中文邮件'],
  ['body big5', '中文郵件'],
] as const;

const BROKEN_MIME_MARKERS = [
  ['mime no boundary', 'mimealpha'],
  ['mime missing close', 'mimebravo'],
  ['mime bad base64', 'mimedelta'],
  ['mime bad quoted-printable', 'mimeecho'],
  ['mime unknown encoding', 'mimefoxtrot'],
] as const;

/** Opens fixtures/mbox-cases through the file input; the result reads the CSP violations so far. */
async function openMboxCases(
  page: Page,
  appUrl: string,
): Promise<() => Promise<string[]>> {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.mboxCases);
  await waitForIndex(page);
  return violations;
}

async function listedSubjects(page: Page): Promise<string[]> {
  return (await page.getByTestId('row-subject').allTextContents()).sort();
}

async function expectSearchLists(
  page: Page,
  query: string,
  subjects: readonly string[],
): Promise<void> {
  await searchInput(page).fill(query);
  await expect.poll(() => listedSubjects(page)).toEqual([...subjects].sort());
}

test('reads East Asian bodies', async ({ page, appUrl }) => {
  const violations = await openMboxCases(page, appUrl);

  await folderRow(page, 'charsets').click();
  for (const [subject, text] of EAST_ASIAN_BODIES) {
    await openMessage(page, subject);
    await expect(page.getByTestId('message-text')).toHaveText(text);
  }
  await folderRow(page, 'rfc2047-headers').click();
  await openMessage(page, '件名');

  expect(await violations()).toEqual([]);
});

test('finds East Asian words', async ({ page, appUrl }) => {
  const violations = await openMboxCases(page, appUrl);

  await expectSearchLists(page, '日本', ['body shift_jis', 'body iso-2022-jp']);
  await expectSearchLists(page, '한국', ['body euc-kr']);
  await expectSearchLists(page, '中文', ['body gb2312', 'body big5']);

  expect(await violations()).toEqual([]);
});

test('opens every broken MIME message', async ({ page, appUrl }) => {
  const violations = await openMboxCases(page, appUrl);

  for (const [subject, marker] of BROKEN_MIME_MARKERS) {
    await expectSearchLists(page, marker, [subject]);
    await openMessage(page, subject);
    await expect(page.getByTestId('message-text')).toContainText(marker);
    await expect(page.getByTestId('reader-error')).toHaveCount(0);
  }

  expect(await violations()).toEqual([]);
});

test('opens messages cut off at the end of a mailbox', async ({
  page,
  appUrl,
}) => {
  const violations = await openMboxCases(page, appUrl);

  await folderRow(page, 'truncated-attachment').click();
  await openMessage(page, 'cut attachment');
  await expect(page.getByTestId('message-text')).toHaveText(
    'cutalpha text before the cut',
  );
  await expect(page.getByTestId('attachment-link')).toHaveText(
    'report.pdf (22 B)',
  );
  await expect(page.getByTestId('reader-error')).toHaveCount(0);

  await folderRow(page, 'truncated-headers').click();
  await openMessage(page, 'cut headers');
  await expect(page.getByTestId('reader-error')).toHaveCount(0);

  expect(await violations()).toEqual([]);
});
