import { expect, test } from './fixtures';
import { collectCspViolations } from './cspViolations';

test('chromium over http uses opfs-sahpool and finds FTS hits', async ({
  page,
  browserName,
  origin,
}) => {
  test.skip(browserName !== 'chromium' || origin !== 'http');
  await page.goto('/');
  await expect(page.getByTestId('storage')).toHaveText('opfs-sahpool');
  await expect(page.getByTestId('fts-unicode61')).toHaveText('ok');
  await expect(page.getByTestId('fts-trigram')).toHaveText('ok');
});

test('second tab is refused the pool with NoModificationAllowedError while the first holds it', async ({
  context,
  browserName,
  origin,
}) => {
  test.skip(browserName !== 'chromium' || origin !== 'http');
  const pageA = await context.newPage();
  await pageA.goto('/');
  await expect(pageA.getByTestId('storage')).toHaveText('opfs-sahpool');

  const pageB = await context.newPage();
  await pageB.goto('/');
  await expect(pageB.getByTestId('storage')).toHaveText('memory');
  await expect(pageB.getByTestId('fallback-reason')).toContainText(
    'NoModificationAllowedError',
  );
});

test('shows an error when the SQLite WASM cannot load', async ({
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
  const error = page.getByTestId('selftest-error');
  await expect(error).toBeVisible({ timeout: 10_000 });
  await expect(error).not.toBeEmpty();
  await expect(page.getByText('Loading')).toBeHidden();
  expect(consoleErrors.join('\n')).toMatch(
    /sqlite3.*\.wasm|wasm|Failed to fetch|NetworkError|aborted/i,
  );
});

// The hosted worker script has no CSP of its own, so only page-level violations are observable here.
test('the page itself has no CSP violations', async ({ page, appUrl }) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(appUrl);
  await expect(page.getByTestId('fts-unicode61')).toBeVisible();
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
  const storage = page.getByTestId('storage');
  const error = page.getByTestId('selftest-error');
  await expect(storage.or(error)).toBeVisible({ timeout: 15_000 });
  const outcome = (await storage.isVisible())
    ? {
        storage: await storage.textContent(),
        fallbackReason:
          (await page.getByTestId('fallback-reason').allTextContents())[0] ??
          null,
      }
    : { error: await error.textContent() };
  await testInfo.attach('file-origin-outcome', {
    body: JSON.stringify(outcome, null, 2),
    contentType: 'application/json',
  });
});
