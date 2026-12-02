import type { Page } from '@playwright/test';
import {
  openIndexDetails,
  openViaInput,
  waitForIndex,
} from './archiveFixtures';
import { collectCspViolations } from './cspViolations';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import {
  copyFixtureToOpfs,
  setPickerTarget,
  stubDirectoryPicker,
} from './opfsFolder';
import {
  THEBAT_MAILBOX_COUNT,
  THEBAT_ROOT_NAME,
  writeTheBatTree,
} from './theBatTree';

skipFileOriginOutsideChromium();

let tree: ReturnType<typeof writeTheBatTree>;

test.beforeAll(() => {
  tree = writeTheBatTree();
});

test.afterAll(() => {
  tree.cleanUp();
});

async function indexedMailboxes(page: Page): Promise<string[]> {
  await waitForIndex(page);
  const details = await openIndexDetails(page);
  await expect(details.getByTestId('index-source-state')).toHaveText(
    Array<string>(THEBAT_MAILBOX_COUNT).fill('complete'),
  );
  const paths = await details
    .getByTestId('index-source')
    .evaluateAll((rows) =>
      rows.map((row) => (row as HTMLElement).dataset.path ?? ''),
    );
  return paths.sort();
}

test('indexes every base of a deep tree opened through the input', async ({
  page,
  appUrl,
}) => {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, tree.root);

  expect(await indexedMailboxes(page)).toHaveLength(THEBAT_MAILBOX_COUNT);
  expect(await violations()).toEqual([]);
});

test.describe('through the directory picker', () => {
  // OPFS handles stand in for the native picker, which only Chromium over http can stub here.
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('finds the same mailboxes as the input', async ({
    page,
    appUrl,
    browser,
  }) => {
    const viaInput = await browser.newPage();
    await viaInput.goto(appUrl);
    await openViaInput(viaInput, tree.root);
    const expected = await indexedMailboxes(viaInput);
    await viaInput.close();

    const violations = await collectCspViolations(page);
    await stubDirectoryPicker(page);
    await page.goto(appUrl);
    await copyFixtureToOpfs(page, tree.root);
    await setPickerTarget(page, THEBAT_ROOT_NAME);
    await page.getByTestId('open-folder').click();

    const viaPicker = await indexedMailboxes(page);
    expect(viaPicker).toHaveLength(THEBAT_MAILBOX_COUNT);
    expect(viaPicker).toEqual(expected);
    expect(await violations()).toEqual([]);
  });
});
