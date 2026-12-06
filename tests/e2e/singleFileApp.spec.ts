import { readFileSync } from 'node:fs';
import {
  openReaderCases,
  READER_CASES_COUNT_TEXT,
} from './helpers/archiveFixtures';
import { collectCspViolations } from './helpers/cspViolations';
import { keepsIndex, SKIP_REASON } from './helpers/engineSupport';
import { expect, test } from './helpers/fixtures';
import { expectIndexGone } from './helpers/rememberedRecords';
import { rowBySubject } from './helpers/messageList';
import { control } from './helpers/controls';

test.skip(({ origin }) => origin !== 'file', SKIP_REASON.singleFileOnly);

test.use({ viewport: { width: 1600, height: 900 } });

test('indexes, searches, reads and exports from disk', async ({
  page,
  appUrl,
  browserName,
}) => {
  const violations = await collectCspViolations(page);
  // The main thread reads picked files only when the worker relays its reads (WebKit).
  await page.addInitScript(() => {
    const original: () => Promise<ArrayBuffer> = Reflect.get(
      Blob.prototype,
      'arrayBuffer',
    );
    const reads = { count: 0 };
    Object.assign(window, { mainThreadBlobReads: reads });
    Blob.prototype.arrayBuffer = function (this: Blob) {
      reads.count += 1;
      return original.call(this);
    };
  });
  await openReaderCases(page, appUrl);
  const mainThreadReads = await page.evaluate(
    () =>
      (window as unknown as { mainThreadBlobReads: { count: number } })
        .mainThreadBlobReads.count,
  );
  if (browserName === 'webkit') expect(mainThreadReads).toBeGreaterThan(0);
  else expect(mainThreadReads).toBe(0);

  await page.getByTestId('search-input').fill('Stromrechnung');
  await expect(page.getByTestId('message-count')).toHaveText('2 messages');

  await rowBySubject(page, 'Plain text note').click();
  await expect(page.getByTestId('header-subject')).toHaveText(
    'Plain text note',
  );

  const downloading = page.waitForEvent('download');
  await page.getByTestId('download-eml').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(
    browserName === 'webkit' ? 'Plain_text_note.eml' : 'Plain text note.eml',
  );
  expect(readFileSync(await download.path()).toString()).toContain(
    'Subject: Plain text note',
  );

  await page.getByTestId('search-input').fill('HTML showcase');
  await expect(rowBySubject(page, 'HTML showcase')).toHaveCount(1);
  await rowBySubject(page, 'HTML showcase').click();
  await expect(page.getByTestId('header-subject')).toHaveText('HTML showcase');
  const attachment = page.getByTestId('attachment-link');
  await expect(attachment).toHaveText('report.pdf (9 B)');
  const downloadingAttachment = page.waitForEvent('download');
  await attachment.click();
  expect((await downloadingAttachment).suggestedFilename()).toBe('report.pdf');
  expect(await violations()).toEqual([]);
});

const READ_ATTEMPTS = `[
  ['text', () => new Blob(['x']).text()],
  ['stream', () => new Blob(['x']).stream()],
  ['FileReader', () => new FileReader().readAsText(new Blob(['x']))],
  ['FileReaderSync', () => new FileReaderSync().readAsText(new Blob(['x']))],
  ['Response', () => new Response(new Blob(['x']))],
  ['Request', () => new Request('http://example.invalid/', { method: 'POST', body: new Blob(['x']) })],
]`;

/** Where the relay does not refuse them, these send a request and trip the CSP check, so they run on WebKit only. */
const NETWORK_ATTEMPTS = `[
  ['fetch body', () => fetch('http://example.invalid/', { method: 'POST', body: new Blob(['x']) })],
  ['fetch blob URL', () => fetch(URL.createObjectURL(new Blob(['x'])))],
]`;

test('refuses the Blob reads it cannot relay, and reads normally elsewhere', async ({
  page,
  appUrl,
  browserName,
}) => {
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);
  const relaying = browserName === 'webkit';
  const worker = page.workers()[0];
  if (!worker) throw new Error('The app worker is not running');

  const attempts = relaying
    ? `${READ_ATTEMPTS}.concat(${NETWORK_ATTEMPTS})`
    : READ_ATTEMPTS;
  const outcomes = await worker.evaluate(`(async () => {
    const outcome = {};
    for (const [name, attempt] of ${attempts}) {
      try {
        await attempt();
        outcome[name] = 'read';
      } catch (error) {
        outcome[name] = String(error);
      }
    }
    outcome.bytes = String((await new Blob(['xyz']).bytes()).length);
    return outcome;
  })()`);

  const outcomeOf = (name: string) =>
    (outcomes as Record<string, string>)[name];
  expect(outcomeOf('bytes')).toBe('3');
  for (const name of Object.keys(outcomes as object)) {
    if (name === 'bytes') continue;
    if (relaying) {
      expect(outcomeOf(name), name).toContain(
        'https://bugs.webkit.org/show_bug.cgi?id=258443',
      );
    } else {
      expect(outcomeOf(name), name).not.toContain('bugs.webkit.org');
    }
  }
  expect(await violations()).toEqual([]);
});

test('keeps the index across a reload where the pool persists', async ({
  page,
  appUrl,
  support,
}) => {
  test.skip(!keepsIndex(support), SKIP_REASON.needsKeptIndex);
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);

  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Reopen reader-cases' }).click();

  await expect(page.getByTestId('message-count')).toHaveText(
    READER_CASES_COUNT_TEXT,
  );
  await expect(page.getByTestId('index-progress')).toHaveCount(0);
  expect(await violations()).toEqual([]);
});

test('removes a remembered archive from disk', async ({
  page,
  appUrl,
  support,
}) => {
  const violations = await collectCspViolations(page);
  await openReaderCases(page, appUrl);
  await control(page, 'closeArchive').click();
  await expect(page.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    support.storageMode,
  );

  await page.getByRole('button', { name: 'Remove reader-cases' }).click();
  await control(page, 'removeArchiveConfirm').click();

  await expect(page.getByTestId('remembered-archive')).toHaveCount(0);
  await expect(page.getByTestId('start-notice')).toHaveText(
    'Removed reader-cases from this browser.',
  );
  if (keepsIndex(support)) {
    await expectIndexGone(page, appUrl, 'reader-cases');
  }
  expect(await violations()).toEqual([]);
});
