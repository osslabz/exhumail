import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test as base } from './helpers/fixtures';
import {
  FIXTURE_DIRS,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { DIST, serveDistCopy, type DistServer } from './helpers/distServer';
import { writeLargeArchive } from './helpers/generatedArchives';
import { routeRemoteContent } from './helpers/remoteContent';
import { defined } from '../unit/helpers/defined';

const SUBPATH_URL = 'http://localhost:8086/exhumail/';
const UPDATE_TEXT = 'A new version of Exhumail is available.';

const test = base.extend<{ distServer: DistServer }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the dependencies from a destructured first argument
  distServer: async ({}, use) => {
    const server = await serveDistCopy();
    await use(server);
    await server.close();
  },
});

test.beforeEach(({ origin }) => {
  test.skip(origin !== 'http', 'service workers need an http origin');
});

const chromiumOnly = (name: string) =>
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    `${name}: installability needs Chromium's CDP`,
  );

/** The first visit installs the worker; the reload is the first page it controls. */
async function becomeControlled(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  await page.reload();
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
}

async function openReaderCases(page: Page): Promise<void> {
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
}

async function openHtmlShowcase(page: Page): Promise<void> {
  await page
    .getByTestId('message-row')
    .filter({
      has: page
        .getByTestId('row-subject')
        .getByText('HTML showcase', { exact: true }),
    })
    .click();
  await expect(page.getByTestId('header-subject')).toHaveText('HTML showcase');
}

async function expectStarts(page: Page): Promise<void> {
  await expect(page.getByTestId('storage-mode')).toBeVisible();
}

async function worksOfflineFrom(
  page: Page,
  context: BrowserContext,
  url: string,
): Promise<void> {
  const violations = await collectCspViolations(page);
  await becomeControlled(page, url);
  await context.setOffline(true);
  await page.reload();
  await expectStarts(page);
  await openReaderCases(page);
  await openHtmlShowcase(page);
  expect(await violations()).toEqual([]);
}

async function requestUpdate(page: Page, server: DistServer): Promise<void> {
  server.publishUpdate();
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) throw new Error('No service worker is registered.');
    await registration.update();
  });
  await expect(page.getByTestId('update-available')).toContainText(UPDATE_TEXT);
}

test('starts and works offline after the first visit', async ({
  page,
  context,
  appUrl,
}) => {
  await worksOfflineFrom(page, context, appUrl);
});

test('reopens an archive url offline', async ({ page, context, appUrl }) => {
  const violations = await collectCspViolations(page);
  await becomeControlled(page, appUrl);
  await openReaderCases(page);
  await expect(page).toHaveURL(/#archive=/);

  await context.setOffline(true);
  await page.reload();

  await expectStarts(page);
  await expect(page).toHaveURL(/#archive=/);
  expect(await violations()).toEqual([]);
});

test('caches app files only', async ({ page, context, appUrl }) => {
  const violations = await collectCspViolations(page);
  const remote = await routeRemoteContent(context);
  await becomeControlled(page, appUrl);
  await openReaderCases(page);
  await openHtmlShowcase(page);
  await page.getByTestId('load-remote').click();
  await expect.poll(() => remote.count('/pixel.png')).toBe(1);

  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    const urls: string[] = [];
    for (const name of names) {
      const cache = await caches.open(name);
      urls.push(...(await cache.keys()).map((request) => request.url));
    }
    return { names, urls, origin: location.origin };
  });
  expect(cached.names).toHaveLength(1);
  expect(cached.names[0]).toContain('precache');
  expect(cached.urls.length).toBeGreaterThan(0);
  expect(
    cached.urls.filter((url) => new URL(url).origin !== cached.origin),
  ).toEqual([]);
  expect(await violations()).toEqual([]);
});

test('leaves the probe to the network', async ({ page, appUrl }) => {
  await becomeControlled(page, appUrl);
  // GitHub Pages and the preview server answer the extensionless address with probe.html.
  for (const address of ['probe.html?phase=1', 'probe?phase=1']) {
    await page.goto(new URL(address, appUrl).href);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Exhumail capability probe',
      }),
    ).toBeVisible();
  }
});

test.describe('in Chromium', () => {
  chromiumOnly('these tests');

  test('works offline under the /exhumail/ subpath', async ({
    page,
    context,
  }) => {
    await worksOfflineFrom(page, context, SUBPATH_URL);
  });

  test('is installable', async ({ page, context, appUrl }) => {
    await page.goto(appUrl);
    const session = await context.newCDPSession(page);
    await expect
      .poll(async () => {
        const { installabilityErrors } = (await session.send(
          'Page.getInstallabilityErrors',
        )) as { installabilityErrors: unknown[] };
        return installabilityErrors;
      })
      .toEqual([]);
  });

  test.describe('with a new version', () => {
    test('reloads into the new version only on Reload', async ({
      page,
      distServer,
    }) => {
      test.setTimeout(180_000);
      const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-pwa-'));
      try {
        const violations = await collectCspViolations(page);
        await becomeControlled(page, distServer.url);
        await openViaInput(page, writeLargeArchive(tempDir, 20_000));
        await expect(page.getByTestId('index-progress')).toBeVisible();
        await page.getByTestId('message-row').first().click();
        const subject = defined(
          await page.getByTestId('header-subject').textContent(),
          'a subject in the header',
        );
        await page.evaluate(() => {
          (window as unknown as { __beforeUpdate: boolean }).__beforeUpdate =
            true;
        });

        await requestUpdate(page, distServer);

        await expect(page.getByTestId('update-available')).toContainText(
          UPDATE_TEXT,
        );
        await expect(page.getByTestId('index-progress')).toBeVisible();
        await expect(page.getByTestId('header-subject')).toHaveText(subject);
        expect(
          await page.evaluate(
            () =>
              (window as unknown as { __beforeUpdate?: boolean })
                .__beforeUpdate,
          ),
        ).toBe(true);

        await page.getByTestId('reload-app').click();

        await expect(page.getByTestId('update-available')).toHaveCount(0);
        await expect
          .poll(() =>
            page.evaluate(async () => {
              const registration =
                await navigator.serviceWorker.getRegistration();
              return {
                controlled: navigator.serviceWorker.controller !== null,
                waiting: registration?.waiting ?? null,
              };
            }),
          )
          .toEqual({ controlled: true, waiting: null });
        await expect(page.getByTestId('storage-mode')).toHaveAttribute(
          'data-mode',
          'opfs-sahpool',
        );
        await expect(page.getByTestId('storage-locked')).toHaveCount(0);
        expect(await violations()).toEqual([]);
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    test('reloads only the tab whose Reload was clicked', async ({
      context,
      distServer,
    }) => {
      test.setTimeout(180_000);
      const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-pwa-'));
      try {
        const indexing = await context.newPage();
        const waiting = await context.newPage();
        const markReloadable = (page: Page) =>
          page.evaluate(() => {
            (window as unknown as { __beforeUpdate: boolean }).__beforeUpdate =
              true;
          });
        // The evaluate throws while the page navigates; that is not a settled answer yet.
        const wasReloaded = (page: Page) =>
          page
            .evaluate(
              () =>
                (window as unknown as { __beforeUpdate?: boolean })
                  .__beforeUpdate,
            )
            .then(
              (marker) => !marker,
              () => false,
            );
        await becomeControlled(indexing, distServer.url);
        await openViaInput(indexing, writeLargeArchive(tempDir, 20_000));
        await expect(indexing.getByTestId('index-progress')).toBeVisible();
        // The second tab cannot get the storage pool, which is all it needs to show the notice.
        await waiting.goto(distServer.url);
        await expect(waiting.getByTestId('storage-locked')).toBeVisible();
        await markReloadable(indexing);
        await markReloadable(waiting);

        await requestUpdate(indexing, distServer);
        await expect(waiting.getByTestId('update-available')).toBeVisible();
        await waiting.getByTestId('reload-app').click();

        await expect.poll(() => wasReloaded(waiting)).toBe(true);
        // A reloaded page queues for the pool lock for a while, and would take it from the tab that reloads next.
        await expect(waiting.getByTestId('storage-locked')).toBeVisible({
          timeout: 15_000,
        });
        expect(await wasReloaded(indexing)).toBe(false);
        await expect(indexing.getByTestId('index-progress')).toBeVisible();
        await expect(indexing.getByTestId('update-available')).toBeVisible();

        await indexing.getByTestId('reload-app').click();

        await expect.poll(() => wasReloaded(indexing)).toBe(true);
        await expect(indexing.getByTestId('update-available')).toHaveCount(0);
        await expect(indexing.getByTestId('storage-mode')).toHaveAttribute(
          'data-mode',
          'opfs-sahpool',
        );
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    test('serves the old version offline while an update waits', async ({
      page,
      context,
      distServer,
    }) => {
      const violations = await collectCspViolations(page);
      await becomeControlled(page, distServer.url);
      await openReaderCases(page);
      await requestUpdate(page, distServer);

      await context.setOffline(true);
      await page.getByTestId('search-input').fill('HTML showcase');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('message-count')).toHaveText('1 message');
      await openHtmlShowcase(page);

      const chunk = readdirSync(join(DIST, 'assets')).find((file) =>
        file.startsWith('workbox-window'),
      );
      expect(chunk).toBeDefined();
      expect(
        await page.evaluate(
          (name) =>
            fetch(new URL(`assets/${name}`, location.href)).then(
              (response) => response.ok,
            ),
          chunk,
        ),
      ).toBe(true);
      expect(await violations()).toEqual([]);
    });

    test('fills the viewport with the notice showing', async ({
      page,
      distServer,
    }) => {
      const violations = await collectCspViolations(page);
      await becomeControlled(page, distServer.url);
      await openReaderCases(page);
      await requestUpdate(page, distServer);

      const heights = await page.evaluate(() => ({
        scroll: document.documentElement.scrollHeight,
        inner: window.innerHeight,
      }));
      expect(heights.scroll).toBe(heights.inner);
      expect(await violations()).toEqual([]);
    });
  });
});
