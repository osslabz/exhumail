import type { Page } from '@playwright/test';
import { JSDOM } from 'jsdom';
import {
  PIXEL_PNG_BASE64,
  REMOTE_ORIGIN,
} from '../../scripts/fixtures/remoteContent';
import { messageDocument } from '../../src/ui/reader/messageDocument';
import { sanitizeMessageHtml } from '../../src/ui/reader/sanitizeMessageHtml';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import { injectMessageFrame, routeRemoteContent } from './remoteContent';

skipFileOriginOutsideChromium();

const R = REMOTE_ORIGIN;

// The sanitiser needs a DOM; the app runs it in the page, the spec runs it on jsdom.
function sanitizeOnJsdom(html: string, allowRemoteImages: boolean) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: new JSDOM('').window,
    configurable: true,
  });
  try {
    return sanitizeMessageHtml(html, {
      allowRemoteImages,
      cidImages: new Map(),
      highlightTerms: [],
    });
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

/** Every vector has its own path, so a request names the vector that leaked. */
const IMAGE_VECTORS = {
  'vec-img-src.png': `<img src="${R}/vec-img-src.png">`,
  'vec-img-srcset.png': `<img srcset="${R}/vec-img-srcset.png 1x">`,
  'vec-picture-source.png': `<picture><source srcset="${R}/vec-picture-source.png"><img src="data:image/png;base64,${PIXEL_PNG_BASE64}"></picture>`,
  'vec-background.png': `<table background="${R}/vec-background.png"><tr><td>x</td></tr></table>`,
  'vec-poster.png': `<video poster="${R}/vec-poster.png"></video>`,
  'vec-input-image.png': `<input type="image" src="${R}/vec-input-image.png">`,
  'vec-svg-image.png': `<svg width="4" height="4"><image href="${R}/vec-svg-image.png" width="4" height="4"/></svg>`,
};

const NEVER_LOADED_BODY = [
  `<p style="background: url(${R}/vec-style-attr.png)">x</p>`,
  '<img src="//remote.exhumail.test/vec-protocol-relative.png">',
  '<img src="vec-relative.png">',
  `<video><source src="${R}/vec-source-element.png"></video>`,
];

const HEAD =
  `<meta http-equiv="refresh" content="0;url=${R}/vec-refresh">` +
  `<link rel="stylesheet" href="${R}/vec-link.css">` +
  `<link rel="preconnect" href="${R}/vec-preconnect">` +
  `<link rel="dns-prefetch" href="${R}/vec-dns-prefetch">` +
  `<link rel="prefetch" href="${R}/vec-prefetch.png">` +
  `<base href="${R}/base/">` +
  `<style>@import url("${R}/vec-import.css"); .a { background: url(${R}/vec-css-style.png) }</style>`;

const MESSAGE_HTML =
  `<html><head>${HEAD}</head><body><p class="a">sentinel</p>` +
  `<img id="sentinel" src="data:image/png;base64,${PIXEL_PNG_BASE64}">` +
  [...Object.values(IMAGE_VECTORS), ...NEVER_LOADED_BODY].join('') +
  '</body></html>';

async function requestedVectors(
  page: Page,
  allowRemoteImages: boolean,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  page.on('request', (request) => {
    const name = /\/(vec-[^/?#]+)/.exec(request.url())?.[1];
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  });
  const sanitized = sanitizeOnJsdom(MESSAGE_HTML, allowRemoteImages);
  const frame = await injectMessageFrame(
    page,
    messageDocument(sanitized, { allowRemoteImages }),
  );
  await expect
    .poll(() =>
      frame
        .locator('#sentinel')
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1);
  await page.waitForTimeout(750);
  return counts;
}

test.beforeEach(async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await expect(page.getByTestId('storage-mode')).toBeVisible();
  await routeRemoteContent(page);
});

test('sends no request for any remote vector before the opt-in', async ({
  page,
}) => {
  const counts = await requestedVectors(page, false);
  expect([...counts]).toEqual([]);
});

test('lets only images load after the opt-in', async ({ page }) => {
  const counts = await requestedVectors(page, true);
  const allowed = new Set(Object.keys(IMAGE_VECTORS));
  expect([...counts.keys()].filter((name) => !allowed.has(name))).toEqual([]);
  expect(counts.get('vec-img-src.png')).toBe(1);
});

test('reports the held-back images to the reader', () => {
  expect(sanitizeOnJsdom(MESSAGE_HTML, false).remoteImages).toBeGreaterThan(0);
  expect(sanitizeOnJsdom(MESSAGE_HTML, true).remoteImages).toBe(0);
});
