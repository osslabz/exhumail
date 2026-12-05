import type { Page } from '@playwright/test';
import {
  EXPECTED_OUTLINES,
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
} from './archiveFixtures';
import { collectCspViolations } from './cspViolations';
import { expect, skipFileOriginOutsideChromium, test } from './fixtures';
import {
  copyFixtureToOpfs,
  removeOpfsFolder,
  setPickerTarget,
  stubDirectoryPicker,
} from './opfsFolder';
import { archiveParam, gotoArchive } from './rememberedRecords';

skipFileOriginOutsideChromium();

async function openAndClose(page: Page, dir: string) {
  await openViaInput(page, dir);
  await expect(page.getByTestId('folder-tree')).toBeVisible();
  await page.getByTestId('close-archive').click();
}

test.describe('remembered by name', () => {
  test('remembers an opened folder and lists it after a reload', async ({
    page,
    appUrl,
    browserName,
    origin,
  }) => {
    const keepsIndex = browserName !== 'webkit' && origin === 'http';
    await page.goto(appUrl);
    await openViaInput(page, FIXTURE_DIRS.thunderbird);
    await expect(page.getByTestId('folder-tree')).toBeVisible();
    await page.goto(appUrl);

    const entries = page.getByTestId('remembered-archive');
    await expect(entries).toHaveCount(1);
    await expect(
      entries.getByRole('button', { name: 'Reopen thunderbird-profile' }),
    ).toBeVisible();
    await expect(entries).toContainText(
      keepsIndex
        ? 'Lists messages from the index. Open the folder again to read them.'
        : 'Choose the folder again.',
    );
  });

  test('opening the same folder again keeps one remembered entry', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openAndClose(page, FIXTURE_DIRS.thunderbird);
    await openAndClose(page, FIXTURE_DIRS.thunderbird);
    await openAndClose(page, FIXTURE_DIRS.thebat);
    await page.goto(appUrl);

    await expect(
      page
        .getByTestId('remembered-archive')
        .getByRole('button', { name: /^Reopen / }),
    ).toHaveText(['Reopen thebat-mail', 'Reopen thunderbird-profile']);
  });

  test('the URL names the open archive', async ({ page, appUrl }) => {
    await page.goto(appUrl);
    await openViaInput(page, FIXTURE_DIRS.thunderbird);
    await expect(page.getByTestId('folder-tree')).toBeVisible();
    expect(archiveParam(page)).toBe('thunderbird-profile');

    await page.getByTestId('close-archive').click();
    await expect(page.getByTestId('open-folder')).toBeVisible();
    expect(archiveParam(page)).toBeNull();
  });
});

test.describe('without a working IndexedDB', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', {
        value: {
          open: () => {
            throw new DOMException('storage disabled', 'SecurityError');
          },
        },
      });
    });
  });

  test('still opens a folder and closes back to the start screen', async ({
    page,
    appUrl,
  }) => {
    await page.goto(appUrl);
    await openViaInput(page, FIXTURE_DIRS.thunderbird);

    expect(await readFolderOutline(page)).toEqual(
      EXPECTED_OUTLINES.thunderbird,
    );
    expect(archiveParam(page)).toBeNull();

    await page.getByTestId('close-archive').click();
    await expect(page.getByTestId('open-folder')).toBeVisible();
    await expect(page.getByTestId('remembered-archive')).toHaveCount(0);
  });
});

// With a persistent index (Chromium and Firefox over http) the same click lists the index instead, see indexOnly.spec.ts.
test('Reopen without a stored handle asks for the folder again', async ({
  page,
  appUrl,
  browserName,
  origin,
}) => {
  test.skip(browserName !== 'webkit' && origin === 'http');
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined });
  });
  await page.goto(appUrl);
  await openAndClose(page, FIXTURE_DIRS.thunderbird);

  const chooser = page.waitForEvent('filechooser');
  await page
    .getByRole('button', { name: 'Reopen thunderbird-profile' })
    .click();
  await (await chooser).setFiles(FIXTURE_DIRS.thunderbird);

  expect(await readFolderOutline(page)).toEqual(EXPECTED_OUTLINES.thunderbird);
});

test.describe('remembered with a directory handle', () => {
  // OPFS handles stand in for the native picker, which only Chromium over http can stub here.
  test.skip(
    ({ browserName, origin }) =>
      browserName !== 'chromium' || origin !== 'http',
  );

  test.beforeEach(async ({ page, appUrl }) => {
    await stubDirectoryPicker(page);
    await page.goto(appUrl);
  });

  async function pickFromOpfs(page: Page, fixtureDir: string) {
    await copyFixtureToOpfs(page, fixtureDir);
    await setPickerTarget(page, fixtureDir.split('/').pop()!);
    await page.getByTestId('open-folder').click();
    await expect(page.getByTestId('folder-tree')).toBeVisible();
  }

  test('reopens a remembered folder on reload without asking', async ({
    page,
    appUrl,
  }) => {
    const readViolations = await collectCspViolations(page);
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    expect(await readFolderOutline(page)).toEqual(
      EXPECTED_OUTLINES.thunderbird,
    );

    await page.goto(appUrl);
    expect(await readFolderOutline(page)).toEqual(
      EXPECTED_OUTLINES.thunderbird,
    );
    expect(await readViolations()).toEqual([]);
  });

  test('the address selects among remembered archives', async ({
    page,
    appUrl,
  }) => {
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await page.getByTestId('close-archive').click();
    await pickFromOpfs(page, FIXTURE_DIRS.thebat);
    const requested: string[] = [];
    page.on('request', (request) => requested.push(request.url()));

    await gotoArchive(page, appUrl, 'thunderbird-profile');
    await expect(page.getByTestId('archive-name')).toHaveText(
      'thunderbird-profile',
    );
    expect(await readFolderOutline(page)).toEqual(
      EXPECTED_OUTLINES.thunderbird,
    );
    await gotoArchive(page, appUrl, 'thebat-mail');
    await expect(page.getByTestId('archive-name')).toHaveText('thebat-mail');
    expect(await readFolderOutline(page)).toEqual(EXPECTED_OUTLINES.thebat);
    await gotoArchive(page, appUrl, 'unknown');
    await expect(page.getByTestId('start-notice')).toHaveText(
      'No remembered archive "unknown".',
    );

    expect(requested.filter((url) => url.includes('archive='))).toEqual([]);
  });

  test('ignores an archive id in the query and removes it', async ({
    page,
    appUrl,
  }) => {
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await page.getByTestId('close-archive').click();
    await pickFromOpfs(page, FIXTURE_DIRS.thebat);

    await page.goto(`${appUrl}?archive=thunderbird-profile`);

    expect(await readFolderOutline(page)).toEqual(EXPECTED_OUTLINES.thebat);
    expect(new URL(page.url()).searchParams.has('archive')).toBe(false);
    expect(archiveParam(page)).toBe('thebat-mail');
  });

  test('cancelling the folder picker leaves the start screen unchanged', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    await setPickerTarget(page, null);
    await page.getByTestId('open-folder').click();

    await expect(page.getByTestId('open-folder')).toBeEnabled();
    await expect(page.getByTestId('start-notice')).toHaveCount(0);
    await expect(page.getByTestId('remembered-archive')).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });

  // The handle survives in IndexedDB and still reports 'granted', so startup opens it.
  // The worker's scan then rejects with NotFoundError, which openFolder returns as the
  // 'unreadable' outcome. App turns that into the "Exhumail can't read <name>: ..." notice.
  test('Reopen asks for permission and opens the folder', async ({
    page,
    appUrl,
  }) => {
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);

    await gotoArchive(page, appUrl, 'unknown');
    await page
      .getByRole('button', { name: 'Reopen thunderbird-profile' })
      .click();

    expect(await readFolderOutline(page)).toEqual(
      EXPECTED_OUTLINES.thunderbird,
    );
  });

  test('Reopen shows a notice when permission is not granted', async ({
    page,
    appUrl,
  }) => {
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await gotoArchive(page, appUrl, 'unknown');
    // Stands in for the user declining the browser's permission prompt.
    await page.evaluate(() => {
      FileSystemHandle.prototype.requestPermission = () =>
        Promise.resolve('denied');
    });
    await page
      .getByRole('button', { name: 'Reopen thunderbird-profile' })
      .click();

    await expect(page.getByTestId('start-notice')).toHaveText(
      'Exhumail has no permission to read thunderbird-profile.',
    );
    await expect(page.getByTestId('folder-tree')).toHaveCount(0);
  });

  test('a remembered folder that is gone shows a notice', async ({
    page,
    appUrl,
  }) => {
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await removeOpfsFolder(page, 'thunderbird-profile');

    await page.goto(appUrl);
    await expect(page.getByTestId('start-notice')).toContainText(
      "Exhumail can't read thunderbird-profile:",
    );
    await expect(page.getByTestId('open-folder')).toBeEnabled();
  });
});
