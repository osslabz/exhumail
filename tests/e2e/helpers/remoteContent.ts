import type { BrowserContext, FrameLocator, Page } from '@playwright/test';
import {
  PIXEL_PNG_BASE64,
  REMOTE_ORIGIN,
} from '../../../scripts/fixtures/remoteContent';
import { MESSAGE_FRAME_SANDBOX } from '../../../src/ui/reader/messageDocument';

export interface RemoteRequests {
  count(path: string): number;
}

/** A page that a service worker controls needs the context: its requests may skip page.route. */
export async function routeRemoteContent(
  target: Page | BrowserContext,
): Promise<RemoteRequests> {
  const counts = new Map<string, number>();
  await target.route(`${REMOTE_ORIGIN}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    counts.set(pathname, (counts.get(pathname) ?? 0) + 1);
    if (pathname.endsWith('.png')) {
      await route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(PIXEL_PNG_BASE64, 'base64'),
      });
    } else if (pathname.endsWith('.css')) {
      await route.fulfill({ contentType: 'text/css', body: '' });
    } else {
      await route.fulfill({ status: 200, body: '' });
    }
  });
  return { count: (path) => counts.get(path) ?? 0 };
}

export async function injectMessageFrame(
  page: Page,
  srcdoc: string,
): Promise<FrameLocator> {
  await page.evaluate(
    ({ sandbox, srcdoc }) =>
      new Promise<void>((resolve) => {
        const frame = document.createElement('iframe');
        frame.id = 'spike-frame';
        frame.setAttribute('sandbox', sandbox);
        frame.addEventListener('load', () => resolve(), { once: true });
        frame.srcdoc = srcdoc;
        document.body.append(frame);
      }),
    { sandbox: MESSAGE_FRAME_SANDBOX, srcdoc },
  );
  return page.frameLocator('#spike-frame');
}
