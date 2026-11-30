import { expect, test } from './fixtures';
import { collectCspViolations } from './cspViolations';

const SUBPATH_URL = 'http://localhost:8086/exhumail/';

test.beforeEach(({ browserName, origin }) => {
  test.skip(browserName !== 'chromium' || origin !== 'http');
});

test('hosted build works when served from the /exhumail/ subpath', async ({
  page,
}) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(SUBPATH_URL);
  await expect(page.getByTestId('storage')).toHaveText('opfs-sahpool');
  await expect(page.getByTestId('fts-unicode61')).toHaveText('ok');
  await expect(page.getByTestId('fts-trigram')).toHaveText('ok');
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
  await expect(page.getByTestId('fts-trigram')).toHaveText('ok');
  expect(wasmUrls).not.toEqual([]);
  const response = await request.get(wasmUrls[0]);
  expect(response.headers()['content-type']).toBe('application/wasm');
});
