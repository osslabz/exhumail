import type { Page } from '@playwright/test';
import {
  openIndexDetails,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';
import {
  copyFixtureToOpfs,
  setPickerTarget,
  stubDirectoryPicker,
} from './helpers/opfsFolder';
import {
  THEBAT_MAILBOX_COUNT,
  THEBAT_ROOT_NAME,
  writeTheBatTree,
} from './helpers/theBatTree';

skipFileOriginOutsideChromium();

let tree: ReturnType<typeof writeTheBatTree>;

test.beforeAll(() => {
  tree = writeTheBatTree();
});

test.afterAll(() => {
  tree.cleanUp();
});

// Every base sits in a folder of its own, so there is one folder row per mailbox.
async function indexedFolders(page: Page): Promise<string[]> {
  await waitForIndex(page);
  const details = await openIndexDetails(page);
  await expect(details.getByTestId('index-folder-state')).toHaveText(
    Array<string>(THEBAT_MAILBOX_COUNT).fill('complete'),
  );
  const folderPaths = await details
    .getByTestId('index-folder')
    .evaluateAll((rows) =>
      rows.map((row) => (row as HTMLElement).dataset.folderPath ?? ''),
    );
  return folderPaths.sort();
}

test('indexes every base of a deep tree opened through the input', async ({
  page,
  appUrl,
}) => {
  const violations = await collectCspViolations(page);
  await page.goto(appUrl);
  await openViaInput(page, tree.root);

  expect(await indexedFolders(page)).toHaveLength(THEBAT_MAILBOX_COUNT);
  expect(await violations()).toEqual([]);
});

test.describe('through the directory picker', () => {
  // OPFS handles stand in for the native picker, which only Chromium over http can stub here.
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('finds the same folders as the input', async ({
    page,
    appUrl,
    browser,
  }) => {
    const viaInput = await browser.newPage();
    await viaInput.goto(appUrl);
    await openViaInput(viaInput, tree.root);
    const expected = await indexedFolders(viaInput);
    await viaInput.close();

    const violations = await collectCspViolations(page);
    await stubDirectoryPicker(page);
    await page.goto(appUrl);
    await copyFixtureToOpfs(page, tree.root);
    await setPickerTarget(page, THEBAT_ROOT_NAME);
    await page.getByTestId('open-folder').click();

    const viaPicker = await indexedFolders(page);
    expect(viaPicker).toHaveLength(THEBAT_MAILBOX_COUNT);
    expect(viaPicker).toEqual(expected);
    expect(await violations()).toEqual([]);
  });
});
