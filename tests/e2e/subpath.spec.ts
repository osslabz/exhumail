import { elementAt } from '../../src/core/indexedAccess';
import { expect, SUBPATH_URL, test } from './helpers/fixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { SKIP_REASON } from './helpers/engineSupport';

test.beforeEach(({ origin }) => {
  test.skip(origin !== 'http', SKIP_REASON.subpathServer);
});

test('hosted build works when served from the /exhumail/ subpath', async ({
  page,
  support,
}) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(SUBPATH_URL);
  await expect(page.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    support.storageMode,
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
