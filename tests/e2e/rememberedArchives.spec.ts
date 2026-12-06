import type { Page } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EXPECTED_OUTLINES,
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
  waitForIndex,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { defined } from '../unit/helpers/defined';
import {
  expect,
  skipFileOriginOutsideChromium,
  test as base,
} from './helpers/fixtures';
import {
  twoMessageMailbox,
  writeSameNamedFolders,
} from './helpers/generatedArchives';
import {
  copyFixtureToOpfs,
  removeOpfsFolder,
  setPickerTarget,
  stubDirectoryPicker,
} from './helpers/opfsFolder';
import {
  archiveParam,
  gotoArchive,
  MISMATCH_QUESTION,
  readRecords,
  rememberWithoutIndex,
  setLastOpened,
} from './helpers/rememberedRecords';

const test = base.extend<{ parentDir: string }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the dependencies from a destructured first argument
  parentDir: async ({}, use) => {
    const parentDir = mkdtempSync(join(tmpdir(), 'exhumail-same-name-'));
    await use(parentDir);
    rmSync(parentDir, { recursive: true, force: true });
  },
});

skipFileOriginOutsideChromium();

const INDEX_ONLY_HINT =
  'Messages are listed from the index. Open the folder again to read them.';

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

  test.describe('same-named folders', () => {
    const FIRST_OUTLINE = ['Mail', '  Inbox'];
    const SECOND_OUTLINE = ['Mail', '  Archive'];
    test('asks about a same-named folder with other mailboxes and keeps both', async ({
      page,
      appUrl,
      parentDir,
    }) => {
      const dialog = page.getByTestId('folder-mismatch-dialog');
      const { first, second } = writeSameNamedFolders(parentDir);
      await page.goto(appUrl);
      await openAndClose(page, first);

      await openViaInput(page, second);
      await expect(dialog).toHaveJSProperty('open', true);
      await expect(dialog).toContainText(
        'Exhumail remembers a folder named Mail with other mailboxes. Update that archive from this folder, or keep both?',
      );
      const keepBoth = dialog.getByRole('button', { name: 'Keep both' });
      await expect(keepBoth).toBeFocused();
      await keepBoth.click();
      expect(await readFolderOutline(page)).toEqual(SECOND_OUTLINE);
      expect(archiveParam(page)).toBe('mail-2');

      await page.getByTestId('close-archive').click();
      await openViaInput(page, second);
      expect(await readFolderOutline(page)).toEqual(SECOND_OUTLINE);
      await expect(dialog).toHaveJSProperty('open', false);
      expect(archiveParam(page)).toBe('mail-2');
      expect((await readRecords(page)).map(({ id }) => id).sort()).toEqual([
        'mail',
        'mail-2',
      ]);

      await page.getByTestId('close-archive').click();
      await openViaInput(page, first);
      expect(await readFolderOutline(page)).toEqual(FIRST_OUTLINE);
      await expect(dialog).toHaveJSProperty('open', false);
      expect(archiveParam(page)).toBe('mail');
    });

    test('keeps both when the same-name question is dismissed', async ({
      page,
      appUrl,
      parentDir,
    }) => {
      const dialog = page.getByTestId('folder-mismatch-dialog');
      const { first, second } = writeSameNamedFolders(parentDir);
      await page.goto(appUrl);
      await openAndClose(page, first);

      await openViaInput(page, second);
      await expect(dialog).toHaveJSProperty('open', true);
      await page.keyboard.press('Escape');
      expect(await readFolderOutline(page)).toEqual(SECOND_OUTLINE);
      expect(archiveParam(page)).toBe('mail-2');
      expect((await readRecords(page)).map(({ id }) => id).sort()).toEqual([
        'mail',
        'mail-2',
      ]);
    });

    test('opens a remembered folder that gained mail without asking', async ({
      page,
      appUrl,
      parentDir,
    }) => {
      const dialog = page.getByTestId('folder-mismatch-dialog');
      const { first } = writeSameNamedFolders(parentDir);
      await page.goto(appUrl);
      await openAndClose(page, first);
      writeFileSync(join(first, 'Inbox'), twoMessageMailbox(true));

      await openViaInput(page, first);
      await expect(page.getByTestId('folder-tree')).toBeVisible();
      await expect(dialog).toHaveJSProperty('open', false);
      expect(archiveParam(page)).toBe('mail');
      expect(await readRecords(page)).toHaveLength(1);
    });

    test('updates the remembered archive from a changed folder once accepted', async ({
      page,
      appUrl,
      parentDir,
    }) => {
      const dialog = page.getByTestId('folder-mismatch-dialog');
      const { first, second } = writeSameNamedFolders(parentDir);
      await page.goto(appUrl);
      await openAndClose(page, first);

      await openViaInput(page, second);
      await dialog.getByRole('button', { name: 'Update archive' }).click();
      expect(await readFolderOutline(page)).toEqual(SECOND_OUTLINE);
      expect(archiveParam(page)).toBe('mail');
      expect(await readRecords(page)).toHaveLength(1);
    });

    test.describe('on the start screen', () => {
      test.use({ locale: 'en-GB', timezoneId: 'UTC' });

      test('tells same-named archives apart by when each was last opened', async ({
        page,
        appUrl,
        parentDir,
      }) => {
        const { first, second } = writeSameNamedFolders(parentDir);
        await page.goto(appUrl);
        await openAndClose(page, first);
        await openViaInput(page, second);
        await page
          .getByTestId('folder-mismatch-dialog')
          .getByRole('button', { name: 'Keep both' })
          .click();
        await expect(page.getByTestId('folder-tree')).toBeVisible();
        await page.getByTestId('close-archive').click();
        await rememberWithoutIndex(page, 'alpha');
        await rememberWithoutIndex(
          page,
          'mail-3',
          Date.UTC(2026, 11, 4, 9, 5),
          'Mail',
        );
        await setLastOpened(page, 'mail', Date.UTC(2026, 10, 3, 12));
        await setLastOpened(page, 'mail-2', Date.UTC(2026, 11, 4, 14, 30));
        await expect(setLastOpened(page, 'unknown', 0)).rejects.toThrow(
          'Could not change unknown: not remembered',
        );
        await page.goto(appUrl);

        const rows = page.getByTestId('remembered-archive');
        await expect(rows).toHaveCount(4);
        for (const lastOpened of [
          'Last opened 3 Nov 2026',
          'Last opened 4 Dec 2026, 14:30',
          'Last opened 4 Dec 2026, 09:05',
        ]) {
          const row = rows.filter({
            has: page.getByRole('button', {
              name: `Reopen Mail. ${lastOpened}`,
              exact: true,
            }),
          });
          await expect(
            row.getByText(lastOpened, { exact: true }),
          ).toBeVisible();
          await expect(
            row.getByRole('button', {
              name: `Remove Mail. ${lastOpened}`,
              exact: true,
            }),
          ).toBeVisible();
        }
        const unique = rows.filter({
          has: page.getByRole('button', { name: 'Reopen alpha', exact: true }),
        });
        await expect(unique).toHaveCount(1);
        await expect(unique).not.toContainText('Last opened');
        await expect(
          unique.getByRole('button', { name: 'Remove alpha', exact: true }),
        ).toBeVisible();
      });
    });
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
    await expect(page.getByTestId('open-folder')).toBeFocused();
  });
});

// With a persistent index (Chromium, Firefox over http) the same click lists the index instead: indexOnly.spec.ts.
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
    await setPickerTarget(
      page,
      defined(fixtureDir.split('/').pop(), 'a fixture folder name'),
    );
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
    expect(await readFolderOutline(page)).toEqual(
      EXPECTED_OUTLINES.thunderbird,
    );
    await gotoArchive(page, appUrl, 'thebat-mail');
    expect(await readFolderOutline(page)).toEqual(EXPECTED_OUTLINES.thebat);
    await gotoArchive(page, appUrl, 'unknown');
    await expect(page.getByTestId('start-notice')).toHaveText(
      'No remembered archive "unknown".',
    );

    expect(requested).toContain(appUrl);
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

  test('canceling the folder picker leaves the start screen unchanged', async ({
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

  test('Reopen without permission opens from the index', async ({
    page,
    appUrl,
  }) => {
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await waitForIndex(page);
    await gotoArchive(page, appUrl, 'unknown');
    // Stands in for the user declining the browser's permission prompt.
    await page.evaluate(() => {
      FileSystemHandle.prototype.requestPermission = () =>
        Promise.resolve('denied');
    });
    await page
      .getByRole('button', { name: 'Reopen thunderbird-profile' })
      .click();

    await expect(page.getByTestId('folder-unavailable')).toContainText(
      `Exhumail has no permission to read thunderbird-profile. ${INDEX_ONLY_HINT}`,
    );
    await expect(page.getByTestId('folder-tree')).toBeVisible();
    expect(archiveParam(page)).toBe('thunderbird-profile');
  });

  // The stored handle still reports 'granted', so startup scans it, and the scan fails with NotFoundError.
  test('a remembered folder that is gone opens from its index', async ({
    page,
    appUrl,
  }) => {
    const banner = page.getByTestId('folder-unavailable');
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await waitForIndex(page);
    await removeOpfsFolder(page, 'thunderbird-profile');

    await page.goto(appUrl);
    await expect(banner).toContainText(
      'Exhumail cannot read thunderbird-profile:',
    );
    await expect(banner).toContainText(INDEX_ONLY_HINT);
    await expect(page.getByTestId('message-row').first()).toBeVisible();
    expect(archiveParam(page)).toBe('thunderbird-profile');

    await page.getByTestId('message-row').first().click();
    const needsFolder = page.getByTestId('reader-needs-folder');
    await expect(needsFolder).toContainText(
      'Open the folder again from the bar above to read this message.',
    );
    await expect(
      banner.getByRole('button', { name: 'Open folder again' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Open folder again' }),
    ).toHaveCount(1);
  });

  test('binds a moved folder to its archive and keeps it after a reload', async ({
    page,
    appUrl,
  }) => {
    const banner = page.getByTestId('folder-unavailable');
    await pickFromOpfs(page, FIXTURE_DIRS.thunderbird);
    await waitForIndex(page);
    await removeOpfsFolder(page, 'thunderbird-profile');
    await copyFixtureToOpfs(page, FIXTURE_DIRS.thunderbird, 'moved-profile');
    await page.goto(appUrl);
    await expect(banner).toBeVisible();

    await setPickerTarget(page, 'moved-profile');
    await banner.getByTestId('open-folder-again').click();
    const dialog = page.getByTestId('folder-mismatch-dialog');
    await expect(dialog).toContainText(MISMATCH_QUESTION);
    await dialog.getByRole('button', { name: 'Use this folder' }).click();
    await waitForIndex(page);
    expect(archiveParam(page)).toBe('thunderbird-profile');

    await page.goto(appUrl);
    await expect(page.getByTestId('archive-name')).toHaveText(
      'thunderbird-profile',
    );
    await expect(banner).toHaveCount(0);
    expect(await readRecords(page)).toEqual([
      {
        id: 'thunderbird-profile',
        rootName: 'thunderbird-profile',
        hasHandle: true,
      },
    ]);
  });
});
