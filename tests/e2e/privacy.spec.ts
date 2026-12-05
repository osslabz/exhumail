import type { Request } from '@playwright/test';
import { FIXTURE_DIRS, openViaInput, waitForIndex } from './archiveFixtures';
import { expect, test } from './fixtures';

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
