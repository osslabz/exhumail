import { elementAt } from '../../src/core/indexedAccess';
import { expect, test } from './helpers/fixtures';
import { collectCspViolations } from './helpers/cspViolations';

const SUBPATH_URL = 'http://localhost:8086/exhumail/';

test.beforeEach(({ browserName, origin }) => {
  test.skip(browserName !== 'chromium' || origin !== 'http');
});

test('hosted build works when served from the /exhumail/ subpath', async ({
  page,
}) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(SUBPATH_URL);
  await expect(page.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    'opfs-sahpool',
  );
  expect(await readViolations()).toEqual([]);
});

test('the subpath server serves .wasm as application/wasm', async ({
  page,
  request,
}) => {
  const wasmUrls: string[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('.wasm')) wasmUrls.push(response.url());
  });
  await page.goto(SUBPATH_URL);
  await expect(page.getByTestId('storage-mode')).toBeVisible();
  expect(wasmUrls).not.toEqual([]);
  const response = await request.get(elementAt(wasmUrls, 0));
  expect(response.headers()['content-type']).toBe('application/wasm');
});
