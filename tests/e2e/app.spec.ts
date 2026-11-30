import { expect, test } from '@playwright/test';
import { collectCspViolations } from './cspViolations';

test('chromium over http uses opfs-sahpool and finds FTS hits', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium');
  await page.goto('/');
  await expect(page.getByTestId('storage')).toHaveText('opfs-sahpool');
  await expect(page.getByTestId('fts-unicode61')).toHaveText('ok');
  await expect(page.getByTestId('fts-trigram')).toHaveText('ok');
});

test('second tab falls back to memory while the first holds the pool', async ({
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium');
  const pageA = await context.newPage();
  await pageA.goto('/');
  await expect(pageA.getByTestId('storage')).toHaveText('opfs-sahpool');

  const pageB = await context.newPage();
  await pageB.goto('/');
  await expect(pageB.getByTestId('storage')).toHaveText('memory');
  await expect(pageB.getByTestId('fallback-reason')).not.toBeEmpty();
});

test('shows an error when the SQLite WASM cannot load', async ({ page }) => {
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
test('the page itself has no CSP violations', async ({ page }) => {
  const readViolations = await collectCspViolations(page);
  await page.goto('/');
  await expect(page.getByTestId('fts-unicode61')).toBeVisible();
  expect(await readViolations()).toEqual([]);
});

test('the CSP violation collector records a blocked inline script', async ({
  page,
}) => {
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
