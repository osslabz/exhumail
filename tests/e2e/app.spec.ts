import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { STORAGE_LOCKED_TEXT } from './helpers/engineSupport';
import { poolLockName, STORAGE_POOL_NAME } from '../../src/worker/storagePool';

const POOL_DIRECTORY = '.exhumail-sahpool';

const countPoolEntries = (page: Page) =>
  page.evaluate(async (name) => {
    const directory = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle(name);
    let count = 0;
    for await (const entry of directory.keys()) {
      void entry;
      count++;
    }
    return count;
  }, POOL_DIRECTORY);

test('chromium over http uses opfs-sahpool', async ({
  page,
  browserName,
  origin,
}) => {
  test.skip(browserName !== 'chromium' || origin !== 'http');
  await page.goto('/');
  await expect(page.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
  );
});

// The second tab waits for the first one's storage lock before it gives up.
const LOCK_WAIT_TIMEOUT_MS = 15_000;

test('a second tab stops with a message while the first holds the pool and starts once it closes', async ({
  context,
  browserName,
  origin,
}) => {
  test.skip(
    !['chromium', 'firefox'].includes(browserName) || origin !== 'http',
  );
  const pageA = await context.newPage();
  await pageA.goto('/');
  await expect(pageA.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
  );
  const entriesBefore = await countPoolEntries(pageA);

  const pageB = await context.newPage();
  await pageB.goto('/');
  await expect(pageB.getByTestId('storage-locked')).toHaveText(
    STORAGE_LOCKED_TEXT,
    { timeout: LOCK_WAIT_TIMEOUT_MS },
  );
  await expect(pageB.getByTestId('open-folder')).toHaveCount(0);
  expect(await countPoolEntries(pageA)).toBe(entriesBefore);

  await pageA.close();
  await expect
    .poll(
      () =>
        pageB.evaluate(async (name) => {
          const { held = [] } = await navigator.locks.query();
          return held.some((lock) => lock.name === name);
        }, poolLockName(STORAGE_POOL_NAME)),
      { timeout: LOCK_WAIT_TIMEOUT_MS },
    )
    .toBe(false);
  await pageB.getByTestId('retry-locked').click();

  await expect(pageB.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
    {
      timeout: LOCK_WAIT_TIMEOUT_MS,
    },
  );
});

test('a second tab starts once the first tab is closed and Try again is pressed', async ({
  context,
  browserName,
  origin,
}) => {
  test.skip(
    !['chromium', 'firefox'].includes(browserName) || origin !== 'http',
  );
  const pageA = await context.newPage();
  await pageA.goto('/');
  await expect(pageA.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
  );
  const pageB = await context.newPage();
  await pageB.goto('/');

  const main = pageB.getByRole('main');
  await expect(main.getByTestId('starting')).toHaveText('Starting…');
  await expect(
    pageB.getByRole('heading', { level: 1, name: 'Exhumail' }),
  ).toBeVisible();
  await expect(main.getByTestId('storage-locked')).toBeVisible({
    timeout: LOCK_WAIT_TIMEOUT_MS,
  });
  await expect(main).toContainText('Close that tab, then try again.');
  const alert = main.getByRole('alert');
  await expect(alert).toContainText(STORAGE_LOCKED_TEXT);
  await expect(alert).toContainText('Close that tab, then try again.');

  await pageA.close();
  await main.getByRole('button', { name: 'Try again' }).click();
  await expect(pageB.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
    {
      timeout: LOCK_WAIT_TIMEOUT_MS,
    },
  );
  await expect(
    pageB.getByRole('button', { name: 'Open folder' }),
  ).toBeVisible();
});

test('shows a startup error when the SQLite WASM cannot load', async ({
  page,
  origin,
}) => {
  test.skip(origin !== 'http');
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.route('**/sqlite3*.wasm', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByTestId('startup-error')).toHaveText(
    'Exhumail could not start: Its search engine did not load. Try again.',
    { timeout: 10_000 },
  );
  await expect(page.getByText('Starting')).toBeHidden();
  await expect
    .poll(() => consoleErrors.join('\n'))
    .toMatch(/The search engine did not load: EngineLoadError: .*Aborted\(/);
});

// Aborting the worker script stands in for a worker that fails to load.
const WORKER_SCRIPT = '**/appWorker-*.js';

test('shows a startup error when the worker cannot load', async ({
  page,
  origin,
}) => {
  test.skip(origin !== 'http');
  await page.route(WORKER_SCRIPT, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByTestId('startup-error')).toHaveText(
    'Exhumail could not start: Its background process stopped.',
    { timeout: 10_000 },
  );
  await expect(page.getByText('Starting')).toBeHidden();
});

test('starts again after the worker could not load', async ({
  page,
  origin,
}) => {
  test.skip(origin !== 'http');
  await page.route(WORKER_SCRIPT, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByTestId('startup-error')).toBeVisible({
    timeout: 10_000,
  });
  await page.unroute(WORKER_SCRIPT);

  await page.getByRole('button', { name: 'Try again' }).click();

  await expect(page.getByTestId('storage-mode')).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId('startup-error')).toHaveCount(0);
});

// The hosted worker script has no CSP of its own, so only page-level violations are observable here.
test('the page itself has no CSP violations', async ({ page, appUrl }) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(appUrl);
  await expect(
    page.getByTestId('storage-mode').or(page.getByTestId('startup-error')),
  ).toBeVisible({ timeout: 15_000 });
  expect(await readViolations()).toEqual([]);
});

// The single-file policy allows inline scripts, so this control only applies to the hosted policy.
test('the CSP violation collector records a blocked inline script', async ({
  page,
  origin,
}) => {
  test.skip(origin !== 'http');
  const readViolations = await collectCspViolations(page);
  await page.goto('/');
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.head.append(script);
  });
  await expect
    .poll(async () => (await readViolations()).length)
    .toBeGreaterThan(0);
});

test('single-file build loads and reports a storage mode', async ({
  page,
  appUrl,
  origin,
}, testInfo) => {
  test.skip(origin !== 'file');
  await page.goto(appUrl);
  const storage = page.getByTestId('storage-mode');
  const error = page.getByTestId('startup-error');
  await expect(storage.or(error)).toBeVisible({ timeout: 15_000 });
  const outcome = (await storage.isVisible())
    ? { storage: await storage.getAttribute('data-mode') }
    : { error: await error.textContent() };
  await testInfo.attach('file-origin-outcome', {
    body: JSON.stringify(outcome, null, 2),
    contentType: 'application/json',
  });
});
