import type { Page } from '@playwright/test';
import {
  FIXTURE_DIRS,
  openViaInput,
  readFolderOutline,
  waitForIndex,
} from './archiveFixtures';
import { expect } from './fixtures';

// WebKit keeps the index in memory, so only Chromium and Firefox over http persist it.
export const keepsIndex = ({
  browserName,
  origin,
}: {
  browserName: string;
  origin: string;
}) => browserName !== 'webkit' && origin === 'http';

/** The question asked before a folder that isn't the archive's own is bound to it. */
export const MISMATCH_QUESTION =
  'This folder is not the one this archive was made from. Use it anyway?';

/** The question asked after the scan when a folder with the archive's name holds other mailboxes. */
export const OTHER_MAILBOXES_QUESTION =
  "This folder has the archive's name, but some of its mailboxes are smaller or gone. Use it for this archive?";

/** The archive id the address names. */
export const archiveParam = (page: Page): string | null =>
  new URLSearchParams(new URL(page.url()).hash.slice(1)).get('archive');

/** Opens the app at an archive's address, which must differ from the current one; resolves once the app has loaded. */
export async function gotoArchive(
  page: Page,
  appUrl: string,
  archiveId: string,
): Promise<void> {
  const loaded = page.waitForEvent('load');
  await page.goto(`${appUrl}#archive=${archiveId}`);
  await loaded;
}

export interface StoredRecord {
  id: string;
  rootName: string;
  hasHandle: boolean;
}

export const readRecords = (page: Page): Promise<StoredRecord[]> =>
  page.evaluate(
    () =>
      new Promise<StoredRecord[]>((resolve, reject) => {
        const opening = indexedDB.open('exhumail');
        opening.onerror = () => reject(new Error(String(opening.error)));
        opening.onsuccess = () => {
          const db = opening.result;
          const reading = db
            .transaction('archives')
            .objectStore('archives')
            .getAll();
          reading.onerror = () => reject(new Error(String(reading.error)));
          reading.onsuccess = () => {
            db.close();
            resolve(
              (
                reading.result as {
                  id: string;
                  rootName: string;
                  handle?: unknown;
                }[]
              ).map(({ id, rootName, handle }) => ({
                id,
                rootName,
                hasHandle: handle !== undefined,
              })),
            );
          };
        };
      }),
  );

/** A remembered archive without a handle whose index was never written. */
export const rememberWithoutIndex = (
  page: Page,
  id: string,
  lastOpenedAt = Date.now(),
  rootName = id,
): Promise<void> =>
  page.evaluate(
    ({ archiveId, openedAt, name }) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('exhumail', 1);
        opening.onupgradeneeded = () => {
          opening.result.createObjectStore('archives', { keyPath: 'id' });
        };
        opening.onerror = () => reject(new Error(String(opening.error)));
        opening.onsuccess = () => {
          const db = opening.result;
          const transaction = db.transaction('archives', 'readwrite');
          transaction.objectStore('archives').put({
            id: archiveId,
            rootName: name,
            lastOpenedAt: openedAt,
          });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () =>
            reject(new Error(String(transaction.error)));
        };
      }),
    { archiveId: id, openedAt: lastOpenedAt, name: rootName },
  );

/** Changes when a remembered archive was last opened. */
export const setLastOpened = (
  page: Page,
  id: string,
  lastOpenedAt: number,
): Promise<void> =>
  page.evaluate(
    ({ archiveId, openedAt }) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('exhumail');
        opening.onerror = () => reject(new Error(String(opening.error)));
        opening.onsuccess = () => {
          const db = opening.result;
          const transaction = db.transaction('archives', 'readwrite');
          const store = transaction.objectStore('archives');
          const reading = store.get(archiveId);
          reading.onsuccess = () => {
            const record = reading.result as
              Record<string, unknown> | undefined;
            if (record) store.put({ ...record, lastOpenedAt: openedAt });
            else transaction.abort();
          };
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onabort = () => {
            db.close();
            reject(
              new Error(
                `Could not change ${archiveId}: ${String(transaction.error ?? 'not remembered')}`,
              ),
            );
          };
        };
      }),
    { archiveId: id, openedAt: lastOpenedAt },
  );

export async function openReaderCases(
  page: Page,
  appUrl: string,
): Promise<string[]> {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
  return readFolderOutline(page);
}

export async function reopenFromIndex(
  page: Page,
  appUrl: string,
): Promise<void> {
  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Reopen reader-cases' }).click();
  await expect(page.getByTestId('message-count')).toHaveText('1204 messages');
}

/** Remembers the archive again without an index: reopening finds one only if removal left a file in the pool. */
export async function expectIndexGone(
  page: Page,
  appUrl: string,
  archiveId: string,
): Promise<void> {
  await rememberWithoutIndex(page, archiveId);
  await page.goto(appUrl);
  await page.getByRole('button', { name: `Reopen ${archiveId}` }).click();
  await expect(page.getByTestId('index-missing')).toContainText(
    'The index for this archive is gone. Open the folder to index it again.',
  );
}
