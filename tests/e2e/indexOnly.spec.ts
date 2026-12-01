import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
  waitForIndex,
} from './archiveFixtures';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import {
  copyFixtureToOpfs,
  setPickerTarget,
  stubDirectoryPicker,
} from './opfsFolder';

skipFileOriginOutsideChromium();

test.use({
  locale: 'de-DE',
  timezoneId: 'UTC',
  viewport: { width: 1600, height: 900 },
});

const INDEX_ONLY_COPY =
  'Lists messages from the index. Open the folder again to read them.';

const archiveParam = (page: Page) =>
  new URL(page.url()).searchParams.get('archive');

const rowBySubject = (page: Page, subject: string) =>
  page.getByTestId('message-row').filter({
    has: page.getByTestId('row-subject').getByText(subject, { exact: true }),
  });

// WebKit keeps the index in memory, so only Chromium and Firefox over http persist it.
const keepsIndex = ({
  browserName,
  origin,
}: {
  browserName: string;
  origin: string;
}) => browserName !== 'webkit' && origin === 'http';

async function openReaderCases(page: Page, appUrl: string): Promise<string[]> {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
  return readFolderOutline(page);
}

async function reopenFromIndex(page: Page, appUrl: string): Promise<void> {
  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Reopen reader-cases' }).click();
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
}

test.describe('with a persistent index', () => {
  test.skip(({ browserName, origin }) => !keepsIndex({ browserName, origin }));

  test('lists messages from the index after a reload without the folder', async ({
    page,
    appUrl,
  }) => {
    const outline = await openReaderCases(page, appUrl);

    await page.goto(appUrl);
    await expect(page.getByTestId('remembered-archive')).toContainText(
      INDEX_ONLY_COPY,
    );
    await page.getByRole('button', { name: 'Reopen reader-cases' }).click();

    await expect(page.getByTestId('archive-name')).toHaveText('reader-cases');
    await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
    expect(await readFolderOutline(page)).toEqual(outline);
    expect(archiveParam(page)).toBe('reader-cases');
    await expect(page.getByTestId('index-progress')).toHaveCount(0);
    await expect(page.getByTestId('index-status')).toHaveCount(0);
    await expect(page.getByTestId('scan-summary')).toHaveCount(0);
  });

  test('asks for the folder again to read a message', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);

    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('reader-needs-folder')).toContainText(
      'Open the folder again to read messages.',
    );

    await page
      .getByTestId('reopen-folder-input')
      .setInputFiles(FIXTURE_DIRS.readerCases);
    await waitForIndex(page);
    await expect(page.getByTestId('scan-summary')).toBeVisible();
    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'HTML showcase',
    );
  });

  test('keeps the archive when another folder is picked', async ({
    page,
    appUrl,
  }) => {
    await openReaderCases(page, appUrl);
    await reopenFromIndex(page, appUrl);
    await rowBySubject(page, 'HTML showcase').click();

    await page
      .getByTestId('reopen-folder-input')
      .setInputFiles(FIXTURE_DIRS.thebat);
    await waitForIndex(page);

    expect(archiveParam(page)).toBe('reader-cases');
    await page.getByTestId('close-archive').click();
    await expect(page.getByTestId('remembered-archive')).toHaveCount(1);
  });
});

test.describe('with the directory picker', () => {
  // OPFS handles stand in for the native picker, which only Chromium over http can stub here.
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test('opens the folder through the picker and reads the message', async ({
    page,
    appUrl,
  }) => {
    await stubDirectoryPicker(page);
    await openReaderCases(page, appUrl);
    await copyFixtureToOpfs(page, FIXTURE_DIRS.readerCases);
    await reopenFromIndex(page, appUrl);
    await setPickerTarget(page, 'reader-cases');

    await rowBySubject(page, 'HTML showcase').click();
    await page.getByTestId('reopen-folder').click();

    await waitForIndex(page);
    await rowBySubject(page, 'HTML showcase').click();
    await expect(page.getByTestId('header-subject')).toHaveText(
      'HTML showcase',
    );
  });
});

test.describe('with an index in memory', () => {
  test.skip(({ browserName, origin }) => keepsIndex({ browserName, origin }));

  test('still asks for the folder', async ({ page, appUrl }) => {
    await openReaderCases(page, appUrl);

    await page.goto(appUrl);
    await expect(page.getByTestId('remembered-archive')).toContainText(
      'Choose the folder again.',
    );
  });
});
