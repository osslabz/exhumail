import type { FrameLocator, Page } from '@playwright/test';
import {
  PIXEL_PNG_BASE64,
  REMOTE_ORIGIN,
} from '../../scripts/fixtures/remoteContent';
import { messageDocument } from '../../src/ui/reader/messageDocument';
import { collectCspViolations } from './helpers/cspViolations';
import { expect, test } from './helpers/fixtures';
import {
  injectMessageFrame,
  routeRemoteContent,
  settleRemoteRequests,
  waitForTwoRenders,
} from './helpers/remoteContent';

const BODY =
  '<p id="attr" style="color: rgb(1, 2, 3)">a</p>' +
  '<p id="rule" class="r">b</p>' +
  `<img id="data" src="data:image/png;base64,${PIXEL_PNG_BASE64}">` +
  `<img id="remote" src="${REMOTE_ORIGIN}/pixel.png">`;
const HEAD = '<style>.r { color: rgb(4, 5, 6); }</style>';

async function openApp(page: Page, appUrl: string): Promise<void> {
  await page.goto(appUrl);
  await expect(page.getByTestId('storage-mode')).toBeVisible();
}

function naturalWidth(frame: FrameLocator, id: string): Promise<number> {
  return frame
    .locator(`#${id}`)
    .evaluate((img: HTMLImageElement) => img.naturalWidth);
}

test('renders inline styles and data images under the app policy', async ({
  page,
  appUrl,
}) => {
  await openApp(page, appUrl);
  await routeRemoteContent(page);
  const frame = await injectMessageFrame(
    page,
    messageDocument(
      { head: HEAD, body: BODY, bodyStyle: '', direction: '' },
      { allowRemoteImages: false },
    ),
  );
  await expect(frame.locator('#attr')).toHaveCSS('color', 'rgb(1, 2, 3)');
  await expect(frame.locator('#rule')).toHaveCSS('color', 'rgb(4, 5, 6)');
  expect(await naturalWidth(frame, 'data')).toBe(1);
});

test('blocks a remote image by default', async ({ page, appUrl }) => {
  await openApp(page, appUrl);
  const remote = await routeRemoteContent(page);
  const frame = await injectMessageFrame(
    page,
    messageDocument(
      { head: HEAD, body: BODY, bodyStyle: '', direction: '' },
      { allowRemoteImages: false },
    ),
  );
  expect(await naturalWidth(frame, 'remote')).toBe(0);
  expect(remote.count('/pixel.png')).toBe(0);
});

test('loads a remote image after the opt-in', async ({ page, appUrl }) => {
  await openApp(page, appUrl);
  const remote = await routeRemoteContent(page);
  const frame = await injectMessageFrame(
    page,
    messageDocument(
      { head: HEAD, body: BODY, bodyStyle: '', direction: '' },
      { allowRemoteImages: true },
    ),
  );
  await expect.poll(() => naturalWidth(frame, 'remote')).toBe(1);
  expect(remote.count('/pixel.png')).toBe(1);
});

test('keeps remote stylesheets and fonts blocked after the opt-in', async ({
  page,
  appUrl,
}) => {
  await openApp(page, appUrl);
  const remote = await routeRemoteContent(page);
  const head =
    `<style>@import url("${REMOTE_ORIGIN}/import.css"); ` +
    `@font-face { font-family: f; src: url("${REMOTE_ORIGIN}/font.woff2"); } ` +
    'p { font-family: f; }</style>';
  const frame = await injectMessageFrame(
    page,
    messageDocument(
      { head, body: BODY, bodyStyle: '', direction: '' },
      { allowRemoteImages: true },
    ),
  );
  await expect.poll(() => naturalWidth(frame, 'remote')).toBe(1);
  // The import delays the frame's load event; a font fetch starts at layout and may come after it.
  await settleRemoteRequests(page, remote);
  expect(remote.count('/import.css')).toBe(0);
  expect(remote.count('/font.woff2')).toBe(0);
});

test('does not report in-frame violations to the app document', async ({
  page,
  appUrl,
}) => {
  const readViolations = await collectCspViolations(page);
  await openApp(page, appUrl);
  await routeRemoteContent(page);
  const frame = await injectMessageFrame(
    page,
    messageDocument(
      { head: HEAD, body: BODY, bodyStyle: '', direction: '' },
      { allowRemoteImages: false },
    ),
  );
  await expect(frame.locator('#attr')).toHaveCSS('color', 'rgb(1, 2, 3)');
  expect(await naturalWidth(frame, 'remote')).toBe(0);
  expect(await readViolations()).toEqual([]);
});

test('blocks remote stylesheets before and after the opt-in', async ({
  page,
  appUrl,
}) => {
  await openApp(page, appUrl);
  const remote = await routeRemoteContent(page);
  const head = `<link rel="stylesheet" href="${REMOTE_ORIGIN}/link.css">`;
  const blocked = await injectMessageFrame(
    page,
    messageDocument(
      { head, body: BODY, bodyStyle: '', direction: '' },
      { allowRemoteImages: false },
    ),
  );
  await expect(blocked.locator('#attr')).toHaveCSS('color', 'rgb(1, 2, 3)');
  await page.evaluate(() => document.getElementById('spike-frame')?.remove());
  const opted = await injectMessageFrame(
    page,
    messageDocument(
      { head, body: BODY, bodyStyle: '', direction: '' },
      { allowRemoteImages: true },
    ),
  );
  await expect.poll(() => naturalWidth(opted, 'remote')).toBe(1);
  expect(remote.count('/link.css')).toBe(0);
});

test('runs no script in the frame', async ({ page, appUrl }) => {
  await openApp(page, appUrl);
  await routeRemoteContent(page);
  await page.evaluate(() => {
    const ran: string[] = [];
    (window as unknown as { frameScripts: string[] }).frameScripts = ran;
    window.addEventListener('message', (event) => {
      ran.push(String(event.data));
    });
  });
  const body =
    '<script>parent.postMessage("script", "*")</script>' +
    '<img id="broken" src="data:image/png;base64,AAAA" onerror="parent.postMessage(\'onerror\', \'*\')">' +
    '<a id="js" href="javascript:parent.postMessage(\'link\', \'*\')">x</a>';
  const frame = await injectMessageFrame(
    page,
    messageDocument(
      { head: '', body, bodyStyle: '', direction: '' },
      { allowRemoteImages: true },
    ),
  );
  const frameScripts = () =>
    page.evaluate(
      () => (window as unknown as { frameScripts: string[] }).frameScripts,
    );
  await frame.locator('#js').click();
  // Only messages posted within two renders of the click come before the barrier; a later one can go unseen.
  await waitForTwoRenders(page);
  await page.evaluate(() => window.postMessage('barrier', '*'));
  await expect.poll(frameScripts).toContain('barrier');
  expect(await frameScripts()).toEqual(['barrier']);
});
