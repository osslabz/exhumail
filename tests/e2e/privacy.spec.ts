import type { Page, Request } from '@playwright/test';
import { FIXTURE_DIRS, openViaInput, waitForIndex } from './archiveFixtures';
import { expect, test } from './fixtures';
import {
  copyFixtureToOpfs,
  type FolderAccessCall,
  readOpfsFolder,
  recordFolderAccess,
  setPickerTarget,
  stubDirectoryPicker,
} from './opfsFolder';

const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);
const APP_WORKER_SCRIPT = /\/assets\/appWorker-[^/]+\.js$/;
const SQLITE_WASM = /\/assets\/sqlite3-[^/]+\.wasm$/;

function leavesOrigin(url: string, appUrl: string): boolean {
  const target = new URL(url);
  return (
    NETWORK_PROTOCOLS.has(target.protocol) &&
    target.origin !== new URL(appUrl).origin
  );
}

const WRITING_CALLS: ReadonlySet<FolderAccessCall['call']> = new Set([
  'createWritable',
  'removeEntry',
  'remove',
  'move',
  'getFileHandle',
  'getDirectoryHandle',
]);

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

// The service worker precaches the same WASM file, so only the referrer marks the app worker's own fetch.
function isFromAppWorker(request: Request): boolean {
  return APP_WORKER_SCRIPT.test(request.headers().referer ?? '');
}

test.describe('over http', () => {
  test.skip(
    ({ origin }) => origin !== 'http',
    'the control needs the worker to fetch its WASM, which the single-file build inlines',
  );

  test('sends no request off the origin while indexing, searching and reading', async ({
    page,
    context,
    appUrl,
  }) => {
    const requests: Request[] = [];
    const settled = new Set<Request>();
    const webSocketUrls: string[] = [];
    context.on('request', (request) => requests.push(request));
    context.on('requestfinished', (request) => settled.add(request));
    context.on('requestfailed', (request) => settled.add(request));
    // WebSockets the app worker opens and service worker requests outside Chromium are not observed.
    page.on('websocket', (webSocket) => webSocketUrls.push(webSocket.url()));
    await page.goto(appUrl);
    await openViaInput(page, FIXTURE_DIRS.readerCases);
    await waitForIndex(page);

    await page.getByTestId('search-input').fill('Stromrechnung');
    await expect(page.getByTestId('message-count')).toHaveText('2 messages');
    await page
      .getByTestId('message-row')
      .filter({
        has: page
          .getByTestId('row-subject')
          .getByText('HTML showcase', { exact: true }),
      })
      .click();
    const body = page.frameLocator('[data-testid="message-body"]');
    await expect(body.locator('#styled')).toBeVisible();
    await expect
      .poll(() => body.locator(':root').evaluate(() => document.readyState))
      .toBe('complete');
    await expect(page.getByTestId('load-remote')).toBeVisible();
    await page
      .getByTestId('message-row')
      .filter({
        has: page
          .getByTestId('row-subject')
          .getByText('Plain text note', { exact: true }),
      })
      .click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );

    await expect
      .poll(() =>
        requests
          .filter((request) => !settled.has(request))
          .map((request) => request.url()),
      )
      .toEqual([]);
    expect(
      requests.some(
        (request) =>
          isFromAppWorker(request) && SQLITE_WASM.test(request.url()),
      ),
    ).toBe(true);
    expect(
      [...requests.map((request) => request.url()), ...webSocketUrls].filter(
        (url) => leavesOrigin(url, appUrl),
      ),
    ).toEqual([]);
  });
});

test.describe('with a picked folder', () => {
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
    'only Chromium over http hands the app writable folder handles here; the file input gives it File snapshots that nothing can write back to',
  );

  test("keeps the folder's entries and bytes through index, reading, re-index and remove", async ({
    page,
    appUrl,
  }) => {
    // Two index runs share the machine with the other engines' workers.
    test.setTimeout(120_000);
    await stubDirectoryPicker(page);
    await page.goto(appUrl);
    await copyFixtureToOpfs(page, FIXTURE_DIRS.readerCases);
    const access = await recordFolderAccess(page);
    await page.reload();
    const before = await readOpfsFolder(page, 'reader-cases');

    await setPickerTarget(page, 'reader-cases');
    await page.getByTestId('open-folder').click();
    await waitForIndex(page);
    // Worker writes that leave bytes and lastModified as they were, in-place identical rewrites or files created and removed again, are not visible.
    expect(await readOpfsFolder(page, 'reader-cases')).toEqual(before);

    await page.getByTestId('search-input').fill('Stromrechnung');
    await expect(page.getByTestId('message-count')).toHaveText('2 messages');
    await rowBySubject(page, 'HTML showcase').click();
    const downloadingAttachment = page.waitForEvent('download');
    await page.getByTestId('attachment-link').click();
    expect((await downloadingAttachment).suggestedFilename()).toBe(
      'report.pdf',
    );
    const downloadingMessage = page.waitForEvent('download');
    await page.getByTestId('download-eml').click();
    expect((await downloadingMessage).suggestedFilename()).toBe(
      'HTML showcase.eml',
    );
    await page.getByTestId('search-input').fill('');
    await rowBySubject(page, 'Plain text note').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'Plain text note',
    );
    expect(await readOpfsFolder(page, 'reader-cases')).toEqual(before);

    // The reload reopens the remembered folder and indexes it again, which skips the unchanged files without reading them.
    await page.reload();
    await waitForIndex(page);
    expect(await readOpfsFolder(page, 'reader-cases')).toEqual(before);

    await page.getByTestId('close-archive').click();
    await page.getByRole('button', { name: 'Remove reader-cases' }).click();
    await page.getByTestId('remove-archive-confirm').click();
    await expect(page.getByTestId('start-notice')).toHaveText(
      'Removed reader-cases from this browser.',
    );
    expect(await readOpfsFolder(page, 'reader-cases')).toEqual(before);

    expect(access.filter(({ call }) => call === 'showDirectoryPicker')).toEqual(
      [{ call: 'showDirectoryPicker', mode: 'read' }],
    );
    expect(
      access.filter(
        ({ call, mode }) =>
          (call === 'queryPermission' || call === 'requestPermission') &&
          mode === 'readwrite',
      ),
    ).toEqual([]);
    expect(access.filter(({ call }) => WRITING_CALLS.has(call))).toEqual([]);
  });
});
