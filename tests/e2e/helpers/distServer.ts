import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createStaticServer } from '../../../scripts/server/staticServer.ts';
import { DIST } from './buildOutput';

export const UPDATE_TEXT = 'A new version of Exhumail is available.';

export interface DistServer {
  url: string;
  /** Changes the bytes of sw.js, which is all a browser needs to see a new version. */
  publishUpdate(): void;
  close(): Promise<void>;
}

/** Serves a copy of dist/ on a free port, since Playwright cannot route the browser's update check of sw.js. */
export async function serveDistCopy(): Promise<DistServer> {
  const root = mkdtempSync(join(tmpdir(), 'exhumail-dist-'));
  cpSync(DIST, root, { recursive: true });
  const server = createStaticServer(root);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const worker = join(root, 'sw.js');
  const original = readFileSync(worker, 'utf8');
  return {
    url: `http://localhost:${port}/`,
    publishUpdate: () => writeFileSync(worker, `${original}\n// next`),
    close: async () => {
      // Chromium may hold a preconnected socket that never sends a request, and close() waits for it.
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** The first visit installs the worker; the reload is the first page it controls. */
export async function becomeControlled(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
}

export async function requestUpdate(
  page: Page,
  server: DistServer,
): Promise<void> {
  server.publishUpdate();
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error('No service worker is registered.');
    await registration.update();
  });
  await expect(page.getByTestId('update-available')).toContainText(UPDATE_TEXT);
}
