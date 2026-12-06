import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  truncateSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIXTURE_DIRS, openViaInput } from './helpers/archiveFixtures';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';

const LARGE_MAILBOX_BYTES = 1_100_000_000;
const MESSAGE_COUNT = 1000;
const MESSAGE_BYTES = LARGE_MAILBOX_BYTES / MESSAGE_COUNT;
const MESSAGE_HEAD =
  'From - Mon Jan  1 00:00:00 2024\nFrom: a@example.org\n\nx\n';

let tempDir: string;
let largeArchiveDir: string;

test.beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'exhumail-e2e-'));
  largeArchiveDir = join(tempDir, 'large-archive');
  mkdirSync(largeArchiveDir);
  const inbox = join(largeArchiveDir, 'Inbox');
  // Many small messages, so a cancel lands at the next message instead of after parsing one 1.1 GB message.
  const fd = openSync(inbox, 'w');
  for (let i = 0; i < MESSAGE_COUNT; i++) {
    writeSync(fd, MESSAGE_HEAD, i * MESSAGE_BYTES);
    // The next separator only counts at the start of a line.
    writeSync(fd, '\n', (i + 1) * MESSAGE_BYTES - 1);
  }
  closeSync(fd);
  truncateSync(inbox, LARGE_MAILBOX_BYTES);
});

test.afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

skipFileOriginOutsideChromium();

test('warns before indexing a large archive in memory mode', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, largeArchiveDir);
  await expect(page.getByTestId('archive-name')).toBeVisible();

  const mode = await page.getByTestId('storage-mode').getAttribute('data-mode');
  test
    .info()
    .annotations.push({ type: 'storage-mode', description: mode ?? '' });

  const warning = page.getByTestId('memory-warning');
  if (mode === 'memory') {
    await expect(warning).toContainText('1.1 GB');
    await page.getByRole('button', { name: 'Index in memory anyway' }).click();
    await expect(warning).toHaveCount(0);
  } else {
    expect(mode).toBe('opfs-sahpool');
    await expect(warning).toHaveCount(0);
  }

  await page.getByTestId('cancel-index').click();
  await expect(page.getByTestId('index-status')).toHaveText(
    'Indexing canceled.',
  );
});

test('does not warn for a small archive in memory mode', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.thunderbird);
  await expect(page.getByTestId('archive-name')).toBeVisible();
  await expect(page.getByTestId('memory-warning')).toHaveCount(0);
});
