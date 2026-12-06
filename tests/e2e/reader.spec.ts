import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { REPORT_PDF_BASE64 } from '../../scripts/fixtures/readerCases';
import { REMOTE_ORIGIN } from '../../scripts/fixtures/remoteContent';
import { elementAt } from '../../src/core/indexedAccess';
import { LONG_DATE_FORMAT } from '../../src/ui/text/formatDate';
import {
  BLOCKED_IMAGE_ATTRIBUTE,
  MESSAGE_FRAME_SANDBOX,
} from '../../src/ui/reader/messageDocument';
import {
  FIXTURE_DIRS,
  folderItem,
  folderRow,
  openViaInput,
  waitForIndex,
} from './archiveFixtures';
import { collectCspViolations } from './cspViolations';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import {
  READER_EDGE_SUBJECTS,
  RTL_ATTACHMENT,
  twoMessageMailbox,
  UNBROKEN_ADDRESS,
  writeDeletedCopyArchive,
  writeDuplicateArchive,
  writeHugeMessageArchive,
  writeNestedCopyArchive,
  writeNewsletterArchive,
  writeNoSenderArchive,
  writeProblemArchive,
  writeReaderEdgeArchive,
  writeTwoMessageArchive,
} from './generatedArchives';
import {
  copyFixtureToOpfs,
  removeOpfsFolder,
  setPickerTarget,
  stubDirectoryPicker,
  writeOpfsFile,
} from './opfsFolder';
import { routeRemoteContent } from './remoteContent';
import { defined } from '../unit/helpers/defined';

skipFileOriginOutsideChromium();

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

// Reading 6 MB in a worker takes a while when engines run side by side.
const HUGE_MESSAGE_TIMEOUT_MS = 30_000;

const REPORT_PDF = Buffer.from(REPORT_PDF_BASE64, 'base64');

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

async function openReaderCases(page: Page, appUrl: string): Promise<void> {
  await page.clock.setFixedTime(new Date('2020-03-13T12:00:00Z'));
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
}

async function openMessage(page: Page, subject: string): Promise<void> {
  await rowBySubject(page, subject).click();
  await expect(page.getByTestId('header-subject')).toHaveText(subject);
}

const frame = (page: Page) => page.frameLocator('[data-testid="message-body"]');

/** The pixel in the bottom right corner of the frame, below the short message. */
async function emptyCornerOfFrame(
  page: Page,
): Promise<{ red: number; green: number; blue: number }> {
  const png = await page.getByTestId('message-body').screenshot();
  const pixel = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The canvas has no 2d context.');
    context.drawImage(bitmap, 0, 0);
    return [
      ...context.getImageData(bitmap.width - 4, bitmap.height - 4, 1, 1).data,
    ];
  }, png.toString('base64'));
  return {
    red: elementAt(pixel, 0),
    green: elementAt(pixel, 1),
    blue: elementAt(pixel, 2),
  };
}

async function boxOf(locator: Locator, what: string) {
  const box = await locator.boundingBox();
  expect(box, `a box for ${what}`).not.toBeNull();
  return defined(box, `a box for ${what}`);
}

test('shows the headers of the HTML showcase', async ({ page, appUrl }) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  await expect(
    page.getByRole('heading', { name: 'HTML showcase' }),
  ).toBeVisible();
  await expect(page.getByTestId('header-from')).toHaveText(
    'Ada Example <ada@example.com>',
  );
  await expect(page.getByTestId('header-to')).toHaveText(
    'Bob Example <bob@example.com>',
  );
  await expect(page.getByTestId('header-cc')).toHaveText('carol@example.com');
  const expectedDate = await page.evaluate(
    (format) =>
      new Intl.DateTimeFormat(undefined, format).format(
        new Date(Date.UTC(2020, 2, 10, 9, 30)),
      ),
    LONG_DATE_FORMAT,
  );
  await expect(page.getByTestId('header-date')).toHaveText(expectedDate);
  await expect(page.getByTestId('header-date')).toHaveAttribute(
    'datetime',
    '2020-03-10T09:30:00.000Z',
  );
  const headers = page.getByTestId('message-headers');
  for (const label of ['From', 'To', 'Cc', 'Date']) {
    await expect(headers.getByText(label, { exact: true })).toBeVisible();
  }

  await openMessage(page, 'Plain text note');
  await expect(page.getByTestId('header-cc')).toHaveCount(0);
});

test('renders the sanitized HTML body in a sandboxed frame', async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  await expect(page.getByTestId('message-body')).toHaveAttribute(
    'sandbox',
    MESSAGE_FRAME_SANDBOX,
  );
  const body = frame(page);
  await expect(body.locator('#styled')).toHaveCSS('color', 'rgb(1, 2, 3)');
  await expect(body.locator('#inline')).toHaveCSS('color', 'rgb(4, 5, 6)');
  for (const forbidden of ['script', 'iframe', 'link', 'base']) {
    await expect(body.locator(forbidden)).toHaveCount(0);
  }
  await expect(body.locator('img[alt=""]')).toHaveCount(1);
  await expect(body.locator('[onerror]')).toHaveCount(0);
  await expect
    .poll(() =>
      body
        .locator('#cid-image')
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(1);
  await expect(body.locator('#link')).toHaveAttribute('target', '_blank');
  await expect(body.locator('#link')).toHaveAttribute(
    'rel',
    'noopener noreferrer',
  );
  await expect(page).toHaveTitle('Exhumail');
});

test('blocks remote images until the user loads them for this message', async ({
  page,
  appUrl,
}) => {
  const remote = await routeRemoteContent(page);
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  const body = frame(page);
  await expect(body.locator('#styled')).toBeVisible();
  expect(remote.count('/pixel.png')).toBe(0);
  await expect(body.locator('#remote-image')).not.toHaveAttribute('src', /.*/);
  await expect(body.locator('#remote-image')).toHaveAttribute(
    BLOCKED_IMAGE_ATTRIBUTE,
    '',
  );
  await expect(page.getByTestId('remote-banner')).toContainText(
    'Remote images in this message are blocked.',
  );
  await expect(page.getByTestId('remote-announcement')).toHaveText(
    'Remote images in this message are blocked.',
  );

  await page.getByTestId('load-remote').click();
  await expect(page.getByTestId('load-remote')).toHaveCount(0);
  await expect(page.getByTestId('remote-banner')).toHaveCount(0);
  await expect(page.getByTestId('remote-announcement')).toBeEmpty();
  await expect
    .poll(() =>
      frame(page)
        .locator('#remote-image')
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(1);
  await expect(frame(page).locator('#remote-image')).not.toHaveAttribute(
    BLOCKED_IMAGE_ATTRIBUTE,
  );
  expect(remote.count('/pixel.png')).toBe(1);
  for (const path of ['/import.css', '/bg.png', '/link.css', '/frame.html']) {
    expect(remote.count(path)).toBe(0);
  }

  await openMessage(page, 'Plain text note');
  await openMessage(page, 'HTML showcase');
  await expect(frame(page).locator('#styled')).toBeVisible();
  await expect(frame(page).locator('#remote-image')).not.toHaveAttribute(
    'src',
    /.*/,
  );
  await expect(frame(page).locator('#remote-image')).toHaveAttribute(
    BLOCKED_IMAGE_ATTRIBUTE,
    '',
  );
  await expect(page.getByTestId('load-remote')).toBeVisible();
  expect(remote.count('/pixel.png')).toBe(1);
  expect(await violations()).toEqual([]);
});

test('keeps focus in the reader after loading remote images', async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  await page.getByRole('button', { name: 'Load remote images' }).focus();
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('reader-pane')).toBeFocused();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(false);
});

test('downloads an attachment without opening it', async ({
  page,
  appUrl,
  context,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  const link = page.getByTestId('attachment-link');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText('report.pdf (9 B)');
  const download = page.waitForEvent('download');
  await link.click();
  const received = await download;
  expect(received.suggestedFilename()).toBe('report.pdf');
  const path = await received.path();
  const { readFile } = await import('node:fs/promises');
  expect(await readFile(path)).toEqual(REPORT_PDF);
  expect(context.pages()).toHaveLength(1);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`fills an attachment button on hover in ${colorScheme}`, async ({
    page,
    appUrl,
  }) => {
    await page.emulateMedia({ colorScheme });
    await routeRemoteContent(page);
    await openReaderCases(page, appUrl);
    await openMessage(page, 'HTML showcase');
    const tokenColor = (token: string) =>
      page.evaluate((name) => {
        const probe = document.createElement('span');
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const { color } = getComputedStyle(probe);
        probe.remove();
        return color;
      }, token);

    const link = page.getByTestId('attachment-link');
    await expect(link).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(link).toHaveCSS('color', await tokenColor('--accent'));
    await link.hover();
    await expect(link).toHaveCSS(
      'background-color',
      await tokenColor('--control-hover'),
    );
    await expect(link).toHaveCSS('color', await tokenColor('--fg'));
  });
}

test('builds a download only when it is clicked', async ({ page, appUrl }) => {
  await page.addInitScript(() => {
    const counted = window as unknown as { __objectUrls: number };
    const original = URL.createObjectURL.bind(URL);
    counted.__objectUrls = 0;
    URL.createObjectURL = (object) => {
      counted.__objectUrls += 1;
      return original(object);
    };
  });
  const objectUrls = () =>
    page.evaluate(
      () => (window as unknown as { __objectUrls: number }).__objectUrls,
    );
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');
  const before = await objectUrls();

  await openMessage(page, 'Plain text note');
  await openMessage(page, 'HTML showcase');
  expect(await objectUrls()).toBe(before);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'report.pdf (9 B)' }).click();
  await download;
  expect(await objectUrls()).toBe(before + 1);
});

test('renders a text body escaped and highlights the search', async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await page.getByTestId('search-input').fill('Stromrechnung');
  // The unfiltered list stays on screen until the search answers, and a click would land on it.
  await expect(page.getByTestId('message-count')).not.toHaveText(
    '1204 messages',
  );
  await openMessage(page, 'Plain text note');

  const text = page.getByTestId('message-text');
  await expect(text).toContainText('<b>not bold</b>');
  await expect(text.locator('b')).toHaveCount(0);
  await expect(text.locator('mark')).toHaveCount(1);
  await expect(text.locator('mark')).toHaveText('Stromrechnung');
  await expect(text).toContainText('From the archive');
  await expect(text).not.toContainText('>From');
});

test('keeps the message frame while the search words stay the same', async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await page.getByTestId('search-input').fill('Stromrechnung');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');
  await openMessage(page, 'HTML showcase');
  await expect(frame(page).locator('mark')).toHaveText('Stromrechnung');
  const body = page.getByTestId('message-body');
  await body.evaluate((element) => {
    const marked = element as HTMLIFrameElement & { loads?: number };
    marked.loads = 0;
    element.addEventListener(
      'load',
      () => (marked.loads = (marked.loads ?? 0) + 1),
    );
  });
  const loads = () =>
    body.evaluate(
      (element) => (element as HTMLIFrameElement & { loads?: number }).loads,
    );
  // The frame keeps an unchanged document anyway, so only the parses show a sanitizer pass that changed nothing.
  await page.evaluate(() => {
    const counted = window as Window & { sanitizerParses?: number };
    counted.sanitizerParses = 0;
    window.DOMParser = class extends DOMParser {
      override parseFromString(
        text: string,
        type: DOMParserSupportedType,
      ): Document {
        counted.sanitizerParses = (counted.sanitizerParses ?? 0) + 1;
        return super.parseFromString(text, type);
      }
    };
  });
  const sanitizerParses = () =>
    page.evaluate(
      () => (window as Window & { sanitizerParses?: number }).sanitizerParses,
    );

  await page.getByTestId('search-input').fill('Stromrechnung has:attachment');
  await expect(page.getByTestId('message-count')).toHaveText('1 message');
  expect(await loads()).toBe(0);
  expect(await sanitizerParses()).toBe(0);

  await page.getByTestId('search-input').fill('Stromrechnung Styled');
  await expect(frame(page).locator('mark')).toHaveCount(2);
  expect(await loads()).toBe(1);
  expect(await sanitizerParses()).toBe(1);
});

test('shows the raw source', async ({ page, appUrl }) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'Plain text note');

  const toggle = page.getByTestId('toggle-source');
  await expect(toggle).toHaveText('Source');
  await toggle.click();
  await expect(toggle).toHaveText('Source');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const source = page.getByTestId('message-source');
  await expect(source).toContainText('Subject: Plain text note');
  await expect(source).toContainText('>From the archive');
  await expect(page.getByTestId('message-text')).toHaveCount(0);

  await toggle.click();
  await expect(page.getByTestId('message-text')).toBeVisible();
  await expect(page.getByTestId('message-source')).toHaveCount(0);
  await expect(toggle).toHaveText('Source');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('drops a Source press made before the selected message shows', async ({
  page,
  appUrl,
}) => {
  await openReaderCases(page, appUrl);
  await openMessage(page, 'Plain text note');

  // Both clicks land inside the delay before the reader switches to the new selection.
  await page.evaluate(() => {
    const rows = document.querySelectorAll('[data-testid="message-row"]');
    (rows[0] as HTMLElement).click();
    (
      document.querySelector('[data-testid="toggle-source"]') as HTMLElement
    ).click();
  });

  await expect(page.getByTestId('header-subject')).toHaveText('Shared message');
  const rowId = await page
    .getByTestId('message-row')
    .first()
    .getAttribute('data-message-id');
  await expect(page.getByTestId('message-headers')).toHaveAttribute(
    'data-message-id',
    rowId ?? '',
  );
  await expect(page.getByTestId('toggle-source')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.getByTestId('message-source')).toHaveCount(0);
  await expect(page.getByTestId('message-text')).toBeVisible();
});

test('lists the other locations of a shared message', async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'Shared message');

  const locations = page.getByTestId('message-locations');
  await expect(locations.getByRole('heading')).toHaveText('In 2 folders');
  await expect(page.getByTestId('message-location')).toHaveText([
    'Mail/Local Folders/Inbox',
    'Mail/Local Folders/Inbox/Archiv',
  ]);
  await expect(
    page.locator('[data-testid="message-location"][data-shown="true"]'),
  ).toHaveCount(1);
  await openMessage(page, 'Plain text note');
  await expect(page.getByTestId('message-locations')).toHaveCount(0);
});

test('marks the shown copy for assistive technology', async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'Shared message');

  const copies = page.getByTestId('message-location');
  await expect(copies).toHaveCount(2);
  await expect(
    page.locator('[data-testid="message-location"][data-shown="true"]'),
  ).toHaveAttribute('aria-current', 'true');
  await expect(
    page.locator('[data-testid="message-location"]:not([data-shown])'),
  ).not.toHaveAttribute('aria-current');
});

test("selects a copy's folder from the reader", async ({ page, appUrl }) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'Shared message');

  await page
    .getByTestId('message-location')
    .filter({ hasText: /Archiv$/ })
    .click();

  await expect(page.getByTestId('search-scope')).toHaveText('Archiv');
  await expect(rowBySubject(page, 'Shared message')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('header-subject')).toHaveText('Shared message');
});

test('labels a message without sender in the reader', async ({
  page,
  appUrl,
}) => {
  const violations = await collectCspViolations(page);
  const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-no-sender-'));
  try {
    await page.goto(appUrl);
    await openViaInput(page, writeNoSenderArchive(tempDir));
    await waitForIndex(page);
    await openMessage(page, 'Without sender');

    await expect(page.getByTestId('header-from')).toHaveText(
      '(unknown sender)',
    );
    expect(await violations()).toEqual([]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("selects a copy's folder inside a collapsed one", async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  const violations = await collectCspViolations(page);
  const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-nested-copy-'));
  try {
    await page.goto(appUrl);
    await openViaInput(page, writeNestedCopyArchive(tempDir));
    await waitForIndex(page);
    await folderRow(page, 'Inbox').getByTestId('folder-toggle').click();
    await openMessage(page, 'Kept twice');

    await page
      .getByTestId('message-location')
      .filter({ hasText: /Old$/ })
      .click();

    await expect(page.getByTestId('search-scope')).toHaveText('Old');
    await expect(rowBySubject(page, 'Kept twice')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(folderItem(page, 'Inbox')).toHaveAttribute('tabindex', '0');
    expect(await violations()).toEqual([]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("names a deleted copy's folder without linking to it", async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  const violations = await collectCspViolations(page);
  const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-deleted-copy-'));
  try {
    await page.goto(appUrl);
    await openViaInput(page, writeDeletedCopyArchive(tempDir));
    await waitForIndex(page);
    await openMessage(page, 'Kept and deleted');

    await expect(
      page.getByTestId('message-location').filter({ hasText: / \(deleted\)$/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: / \(deleted\)$/ }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Inbox$/ })).toBeVisible();
    await folderRow(page, 'Old').click();
    await expect(page.getByTestId('search-scope')).toHaveText('Old');
    await expect(page.getByTestId('show-deleted')).not.toBeChecked();
    await expect(page.getByTestId('message-count')).toHaveText('No messages');
    await expect(rowBySubject(page, 'Kept and deleted')).toHaveCount(0);
    expect(await violations()).toEqual([]);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('reads a deleted message', async ({ page, appUrl }) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await page.getByTestId('show-deleted').check();
  await openMessage(page, 'Deleted draft');

  await expect(page.getByTestId('message-text')).toHaveText('Draft text.');
});

test('keeps the message frame light in dark mode', async ({ page, appUrl }) => {
  await routeRemoteContent(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  await expect(frame(page).locator('#styled')).toBeVisible();
  const { red, green, blue } = await emptyCornerOfFrame(page);
  expect(Math.min(red, green, blue)).toBeGreaterThanOrEqual(250);

  await openMessage(page, 'Plain text note');
  await expect(page.getByTestId('message-text')).toHaveCSS(
    'color',
    'rgb(230, 237, 243)',
  );
});

test('shows attachments in a bar above the body', async ({ page, appUrl }) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  const link = await boxOf(
    page.getByTestId('attachment-link'),
    'the attachment link',
  );
  const toggle = await boxOf(
    page.getByTestId('toggle-source'),
    'the source toggle',
  );
  const body = await boxOf(
    page.getByTestId('message-body'),
    'the message body',
  );
  expect(link.y + link.height).toBeLessThanOrEqual(body.y);
  expect(Math.abs(toggle.y - link.y)).toBeLessThanOrEqual(4);
});

test('tabs through the attachments, the download, Source, then the remote images button', async ({
  page,
  appUrl,
}) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);
  await openMessage(page, 'HTML showcase');

  await page.getByTestId('attachment-link').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('download-eml')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('toggle-source')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('load-remote')).toBeFocused();
});

test('the reading pane is a focusable region', async ({ page, appUrl }) => {
  await routeRemoteContent(page);
  await openReaderCases(page, appUrl);

  const pane = page.getByTestId('reader-pane');
  await expect(
    page.getByRole('region', { name: 'Message', exact: true }),
  ).toHaveCount(1);
  await expect(pane).toHaveAttribute('tabindex', '0');
  await openMessage(page, 'Plain text note');
  await page.getByTestId('message-headers').click();
  await expect(pane).toBeFocused();
});

test.describe('generated archives', () => {
  let tempDir: string;
  let archiveDir: string;

  test.beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'exhumail-reader-e2e-'));
    archiveDir = writeNewsletterArchive(tempDir, REMOTE_ORIGIN);
  });

  test.afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test('keeps the background and text colours of a newsletter body', async ({
    page,
    appUrl,
  }) => {
    await routeRemoteContent(page);
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, 'Newsletter');

    const body = frame(page).locator('body');
    await expect(body).toHaveCSS('background-color', 'rgb(16, 32, 48)');
    await expect(body).toHaveCSS('color', 'rgb(255, 255, 255)');
    // A transparent root lets the body background paint the whole canvas (CSS 2, section 14.2).
    await expect(frame(page).locator('html')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    const copy = frame(page).locator('#copy');
    expect(
      await copy.locator('xpath=..').evaluate((node) => node.nodeName),
    ).toBe('BODY');
  });

  test('keeps the text direction the mail body declares', async ({
    page,
    appUrl,
  }) => {
    await routeRemoteContent(page);
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, 'Right to left');

    await expect(frame(page).locator('#copy')).toHaveCSS('direction', 'rtl');
  });

  test('lists two copies in one folder', async ({ page, appUrl }) => {
    await routeRemoteContent(page);
    await page.goto(appUrl);
    await openViaInput(page, writeDuplicateArchive(tempDir));
    await waitForIndex(page);
    await openMessage(page, 'Stored twice');

    await expect(
      page.getByTestId('message-locations').getByRole('heading'),
    ).toHaveText('2 copies in 1 folder');
    await expect(page.getByTestId('message-location')).toHaveText([
      'Inbox',
      'Inbox',
    ]);
  });

  test('reads a message with hostile base elements without a policy violation', async ({
    page,
    appUrl,
  }) => {
    await routeRemoteContent(page);
    const violations = await collectCspViolations(page);
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, 'Base tricks');

    await expect(frame(page).locator('#copy')).toHaveText("Don't lose this");
    await expect(frame(page).locator('basefont, base')).toHaveCount(0);
    expect(await violations()).toEqual([]);
  });

  test('marks blocked images at the size the mail gives them', async ({
    page,
    appUrl,
  }) => {
    const remote = await routeRemoteContent(page);
    const violations = await collectCspViolations(page);
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, 'Blocked images');

    const image = (id: string) => frame(page).locator(`#${id}`);
    const boxOf = (id: string) =>
      image(id).evaluate((element) => {
        const { width, height } = element.getBoundingClientRect();
        return {
          width,
          height,
          em: parseFloat(getComputedStyle(element).fontSize),
        };
      });
    const blocked = [
      'banner',
      'letter',
      'hero',
      'spacer',
      'bare',
      'tracker',
      'sized',
      'cell',
    ];
    for (const id of blocked) {
      await expect(image(id)).toHaveAttribute(BLOCKED_IMAGE_ATTRIBUTE, '');
      await expect(image(id)).not.toHaveAttribute('src', /.*/);
    }
    await expect(image('banner')).toHaveAttribute('alt', 'Banner');
    for (const id of ['banner', 'letter', 'hero']) {
      const box = await boxOf(id);
      expect(box.width, id).toBe(600);
      expect(box.height, id).toBeGreaterThan(0);
      expect(box.height, id).toBeLessThan(3 * box.em);
    }
    for (const id of ['spacer', 'bare']) {
      expect((await boxOf(id)).height, id).toBe(0);
    }
    expect(await boxOf('tracker')).toMatchObject({ width: 0, height: 0 });
    for (const id of ['sized', 'cell']) {
      expect(await boxOf(id), id).toMatchObject({ width: 120, height: 40 });
    }
    await expect(image('sized')).toHaveCSS(
      'background-color',
      'rgb(246, 248, 250)',
    );
    await expect(image('sized')).toHaveCSS(
      'box-shadow',
      /rgb\(209, 217, 224\).*inset|inset.*rgb\(209, 217, 224\)/,
    );
    await expect(image('cell')).toHaveCSS('display', 'block');
    expect(remote.count('/banner.png')).toBe(0);

    await page.getByTestId('load-remote').click();
    for (const id of blocked) {
      await expect
        .poll(() =>
          image(id).evaluate(
            (element: HTMLImageElement) => element.naturalWidth,
          ),
        )
        .toBeGreaterThan(0);
      await expect(image(id)).not.toHaveAttribute(BLOCKED_IMAGE_ATTRIBUTE);
    }
    expect(await violations()).toEqual([]);
  });

  test('reports a message that cannot be parsed and still shows its source', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openViaInput(page, writeProblemArchive(tempDir));
    await waitForIndex(page);
    await rowBySubject(page, '(no subject)').click();

    await expect(page.getByTestId('reader-error')).toContainText(
      'Exhumail could not parse this message.',
    );
    await expect(page.getByTestId('header-subject')).toHaveCount(0);
    await page.getByTestId('toggle-source').click();
    await expect(page.getByTestId('message-source')).toContainText('X-Pad: ');
  });

  test('scrolls long source lines sideways', async ({ page, appUrl }) => {
    await page.goto(appUrl);
    await openViaInput(
      page,
      writeProblemArchive(mkdtempSync(join(tempDir, 'sideways-'))),
    );
    await waitForIndex(page);

    await rowBySubject(page, 'Fine message').click();
    await expect(page.getByTestId('message-text')).toHaveCSS(
      'white-space',
      'pre-wrap',
    );

    await rowBySubject(page, '(no subject)').click();
    await expect(page.getByTestId('reader-error')).toBeVisible();
    await page.getByTestId('toggle-source').click();
    const source = page.getByTestId('message-source');
    await expect(source).toContainText('X-Pad: ');
    await expect(source).toHaveCSS('white-space', 'pre');
    await expect(source).toHaveCSS('overflow-x', 'auto');
    const overflows = await source.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    );
    expect(overflows).toBe(true);
    const region = page.getByRole('region', { name: 'Message source' });
    await region.focus();
    await expect(region).toBeFocused();
  });

  test('caps the source of a huge message and says so', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openViaInput(page, writeHugeMessageArchive(tempDir));
    await waitForIndex(page);
    await rowBySubject(page, 'Huge message').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Huge message',
      { timeout: HUGE_MESSAGE_TIMEOUT_MS },
    );

    await page.getByTestId('toggle-source').click();
    await expect(page.getByTestId('source-truncated')).toHaveText(
      /^Showing the first 5\.0 MB of 6\.\d MB\.$/,
      { timeout: HUGE_MESSAGE_TIMEOUT_MS },
    );
    const source = page.getByTestId('message-source');
    await expect(source).toContainText('Subject: Huge message');
    const shownLength = await source.evaluate(
      (element) => element.textContent.length,
    );
    expect(shownLength).toBeLessThanOrEqual(5 * 1024 * 1024);
  });

  test('offers no button when only CSS references were blocked', async ({
    page,
    appUrl,
  }) => {
    const remote = await routeRemoteContent(page);
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, 'Styled only');

    await expect(frame(page).locator('#copy')).toBeVisible();
    await expect(page.getByTestId('remote-banner')).toHaveCount(0);
    await expect(page.getByTestId('load-remote')).toHaveCount(0);
    expect(remote.count('/import.css')).toBe(0);
    expect(remote.count('/bg.png')).toBe(0);
  });
});

test.describe('reader edge cases', () => {
  let tempDir: string;
  let archiveDir: string;

  test.beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'exhumail-reader-edge-'));
    archiveDir = writeReaderEdgeArchive(tempDir);
  });

  test.afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  // No test clicks a link: following one would contact example.com.
  test('links web and mail addresses in a plain-text body', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, READER_EDGE_SUBJECTS.links);

    const text = page.getByTestId('message-text');
    await expect(text.getByRole('link')).toHaveCount(4);
    const pageLink = text.getByRole('link', {
      name: 'https://example.com/page',
    });
    await expect(pageLink).toHaveAttribute('href', 'https://example.com/page');
    await expect(pageLink).toHaveAttribute('target', '_blank');
    await expect(pageLink).toHaveAttribute('rel', 'noopener noreferrer');
    const mailLink = text.getByRole('link', { name: 'alice@example.com' });
    await expect(mailLink).toHaveAttribute('href', 'mailto:alice@example.com');
    await expect(
      text.getByRole('link', { name: 'www.example.org' }),
    ).toHaveAttribute('href', 'http://www.example.org/');
    await expect(text).toContainText('javascript:alert(1)');
    await expect(
      text.getByRole('link', { name: /javascript|ftp/ }),
    ).toHaveCount(0);
    // Resolving the link hosts ahead would tell a DNS resolver that the mail was opened.
    await expect(
      page.locator('meta[http-equiv="x-dns-prefetch-control"]'),
    ).toHaveAttribute('content', 'off');

    await page.getByTestId('search-input').fill('example');
    await expect(mailLink.locator('mark')).toHaveText('example');
    // Whitespace between the tags inside the <pre> would show in the text.
    expect(await mailLink.textContent()).toBe('alice@example.com');
  });

  test('collapses a long recipient list behind Show all', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, READER_EDGE_SUBJECTS.recipients);

    const to = page.getByTestId('header-to');
    await expect(to).toContainText('r05@example.org');
    await expect(to).not.toContainText('r06@example.org');
    const showAllTo = to.getByRole('button', { name: 'Show all 60' });
    await expect(showAllTo).toHaveAttribute('aria-expanded', 'false');
    await expect(showAllTo).toHaveAttribute(
      'aria-controls',
      defined(await to.getAttribute('id'), 'an id on the To line'),
    );
    await expect(
      page
        .getByTestId('header-cc')
        .getByRole('button', { name: 'Show all 30' }),
    ).toBeVisible();
    await expect(page.getByTestId('message-text')).toBeInViewport();

    await showAllTo.focus();
    await page.keyboard.press('Enter');
    await expect(to).toContainText('r60@example.org');
    const fewer = to.getByRole('button', { name: 'Show fewer' });
    await expect(fewer).toBeFocused();
    await expect(fewer).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('header-cc')).not.toContainText(
      'c06@example.org',
    );
  });

  test('sets the direction of the headers from their text', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, READER_EDGE_SUBJECTS.rtl);

    await expect(page.getByTestId('header-subject')).toHaveCSS(
      'direction',
      'rtl',
    );
    await expect(page.getByTestId('header-from')).toHaveCSS('direction', 'rtl');
    await expect(page.getByTestId('header-to')).toHaveCSS('direction', 'ltr');
  });

  test('keeps the size after a right-to-left attachment name', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, READER_EDGE_SUBJECTS.rtl);

    const link = page.getByTestId('attachment-link');
    await expect(link).toHaveAccessibleName(`${RTL_ATTACHMENT} (9 B)`);
    const name = link.locator('bdi');
    await expect(name).toHaveText(RTL_ATTACHMENT);
    const [nameRight, sizeLeft] = await link.evaluate((button) => {
      const bdi = button.querySelector('bdi');
      const size = bdi?.nextSibling;
      if (!bdi || !size) throw new Error('no name and size in the button');
      const range = document.createRange();
      range.selectNodeContents(size);
      return [
        bdi.getBoundingClientRect().right,
        range.getBoundingClientRect().left,
      ];
    });
    expect(sizeLeft).toBeGreaterThanOrEqual(nameRight - 1);
  });

  test('keeps the body of a long recipient list in view on a narrow screen', async ({
    page,
    appUrl,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(appUrl);
    await openViaInput(page, archiveDir);
    await waitForIndex(page);
    await openMessage(page, READER_EDGE_SUBJECTS.recipients);

    await expect(
      page
        .getByTestId('header-to')
        .getByRole('button', { name: 'Show all 60' }),
    ).toBeVisible();
    await expect(page.getByTestId('header-cc')).toContainText(UNBROKEN_ADDRESS);
    await expect(page.getByTestId('message-text')).toBeInViewport();
    const reader = page.getByTestId('reader-pane');
    const { scrollWidth, clientWidth } = await reader.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
});

test.describe('after the mailbox changed', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  const READER_INBOX = 'Mail/Local Folders/Inbox';

  async function openFromOpfs(
    page: Page,
    appUrl: string,
    dir: string,
  ): Promise<string> {
    const name = defined(dir.split('/').pop(), 'a folder name');
    await stubDirectoryPicker(page);
    await page.goto(appUrl);
    await copyFixtureToOpfs(page, dir);
    await setPickerTarget(page, name);
    await page.getByTestId('open-folder').click();
    await waitForIndex(page);
    return name;
  }

  test('offers to index again, which reloads the open message', async ({
    page,
    appUrl,
  }) => {
    const folder = await openFromOpfs(page, appUrl, FIXTURE_DIRS.readerCases);
    await openMessage(page, 'Plain text note');
    const original = readFileSync(join(FIXTURE_DIRS.readerCases, READER_INBOX));
    await writeOpfsFile(
      page,
      folder,
      READER_INBOX,
      Buffer.concat([Buffer.from('\n\n'), original]),
    );

    await rowBySubject(page, 'HTML showcase').click();

    await expect(page.getByTestId('reader-error')).toContainText(
      'The mailbox changed after it was indexed. Index it again to read this message.',
    );
    await expect(page.getByTestId('reader-error')).toHaveAttribute(
      'data-message-id',
      (await rowBySubject(page, 'HTML showcase').getAttribute(
        'data-message-id',
      )) ?? '',
    );
    await expect(page.getByTestId('header-subject')).toHaveCount(0);
    await expect(page.getByTestId('download-eml')).toHaveCount(0);
    await page.getByTestId('reindex').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'HTML showcase',
    );
    await removeOpfsFolder(page, folder);
  });

  test('marks the deleted copy it read when the live one changed', async ({
    page,
    appUrl,
  }) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-reader-fallback-'));
    try {
      const archiveDir = writeDeletedCopyArchive(tempDir);
      const folder = await openFromOpfs(page, appUrl, archiveDir);
      await openMessage(page, 'Other message');
      const original = readFileSync(join(archiveDir, 'Inbox'));
      await writeOpfsFile(
        page,
        folder,
        'Inbox',
        Buffer.concat([Buffer.from('\n\n'), original]),
      );

      await openMessage(page, 'Kept and deleted');

      const shown = page.locator(
        '[data-testid="message-location"][data-shown="true"]',
      );
      await expect(shown).toHaveText(/ \(deleted\)$/);
      await expect(shown).toHaveAttribute('aria-current', 'true');
      await expect(shown).toHaveCSS('font-weight', '600');
      await expect(
        page.getByRole('button', { name: / \(deleted\)$/ }),
      ).toHaveCount(0);
      await removeOpfsFolder(page, folder);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('says so when the message is gone after indexing again', async ({
    page,
    appUrl,
  }) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-reader-gone-'));
    try {
      const folder = await openFromOpfs(
        page,
        appUrl,
        writeTwoMessageArchive(tempDir),
      );
      await openMessage(page, 'Keeper');
      await openMessage(page, 'Doomed');
      await writeOpfsFile(page, folder, 'Inbox', twoMessageMailbox(false));

      await openMessage(page, 'Keeper');
      await rowBySubject(page, 'Doomed').click();
      await page.getByTestId('reindex').click();

      await expect(page.getByTestId('reader-error')).toHaveText(
        'This message is no longer in the index.',
      );
      await removeOpfsFolder(page, folder);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('asks for the folder again when a picked mailbox changed', async ({
    page,
    appUrl,
  }) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-reader-picked-'));
    try {
      const archiveDir = writeTwoMessageArchive(tempDir);
      await page.goto(appUrl);
      await openViaInput(page, archiveDir);
      await waitForIndex(page);
      const inbox = join(archiveDir, 'Inbox');
      // A longer first body moves Doomed, and the file still starts as an mbox for the next scan.
      writeFileSync(
        inbox,
        readFileSync(inbox, 'utf8').replace('Body.', 'A longer body.'),
      );

      await rowBySubject(page, 'Doomed').click();

      await expect(page.getByTestId('reader-error')).toContainText(
        'The mailbox changed after it was indexed. Open the folder again to index it and read this message.',
      );
      await expect(page.getByTestId('reindex')).toHaveCount(0);
      await page.getByTestId('reindex-folder-input').setInputFiles(archiveDir);
      // The reopened view starts without a message, which tells it from the old one.
      await expect(page.getByTestId('reader-placeholder')).toBeVisible();
      await waitForIndex(page);
      await rowBySubject(page, 'Doomed').click();
      await expect(page.getByTestId('header-subject')).toHaveText('Doomed');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
