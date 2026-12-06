import { AxeBuilder } from '@axe-core/playwright';
import { describeStorageMode } from '../../src/ui/storage/storageModeText.ts';
import { collectCspViolations } from './helpers/cspViolations';
import { SKIP_REASON } from './helpers/engineSupport';
import { dropFileOn, reportsDropEffect } from './helpers/fileDrop';
import type { EngineSupport } from './helpers/engineSupport';
import { expect, test } from './helpers/fixtures';

const hasFolderPicker = (support: EngineSupport): boolean =>
  support.probe['api.showDirectoryPicker'] === 'supported';

test('welcomes the user with a logo, a tagline and the points this browser needs', async ({
  page,
  appUrl,
  support,
}) => {
  const readViolations = await collectCspViolations(page);
  await page.goto(appUrl);

  const logo = page.getByTestId('start-logo');
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute('alt', '');
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Exhumail');
  await expect(page.getByTestId('start-tagline')).toHaveText(
    'Read and search your old mail archives, right in your browser.',
  );
  const points = page.getByTestId('start-points');
  // Browsers without a folder picker add a fourth point about picking the folder again.
  await expect(points.getByRole('listitem')).toHaveCount(
    hasFolderPicker(support) ? 3 : 4,
  );
  await expect(points).toContainText(
    'Thunderbird, Postbox and other mbox files, and The Bat! message bases.',
  );
  await expect(points).toContainText(
    'Indexed in this browser. Nothing is uploaded, and your files are only read.',
  );
  expect(await readViolations()).toEqual([]);
});

test('says the index outlasts the page only where it does', async ({
  page,
  appUrl,
  support,
}) => {
  await page.goto(appUrl);
  await expect(page.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    support.storageMode,
  );
  await expect(page.getByTestId('start-points')).toContainText(
    support.storageMode === 'opfs-sahpool'
      ? 'The index stays, so reopening is instant.'
      : 'The index is kept only while this page is open.',
  );
});

test('names the storage mode in words', async ({ page, appUrl, support }) => {
  await page.goto(appUrl);
  await expect(page.getByTestId('storage-mode')).toHaveAttribute(
    'data-mode',
    support.storageMode,
  );
  await expect(page.getByTestId('storage-mode')).toHaveText(
    describeStorageMode(support.storageMode),
  );
  await expect(page.getByTestId('storage-mode')).not.toContainText('opfs');
});

test('says up front when this browser asks for the folder on each visit', async ({
  page,
  appUrl,
  support,
}) => {
  await page.goto(appUrl);
  const point = page
    .getByTestId('start-points')
    .getByText(
      'This browser forgets the folder between visits, so you pick it again to read your messages.',
    );
  await expect(point).toHaveCount(hasFolderPicker(support) ? 0 : 1);
});

test('the drop card holds the Open folder button', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await expect(
    page.getByTestId('drop-zone').getByTestId('open-folder'),
  ).toBeVisible();
});

test('offers a closed Which folder? hint that opens by keyboard', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  const help = page.getByTestId('folder-help');
  await expect(help).not.toHaveAttribute('open', '');

  await page.getByText('Which folder?').focus();
  await page.keyboard.press('Enter');
  await expect(help).toHaveAttribute('open', '');
  await expect(
    help.getByRole('term').filter({ hasText: 'Thunderbird' }),
  ).toBeVisible();
});

test('fits the hint into a 390 px window', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(appUrl);
  await page.getByText('Which folder?').click();
  await expect(page.getByTestId('folder-help')).toHaveAttribute('open', '');

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});

test('links to the source on GitHub', async ({ page, appUrl }) => {
  await page.goto(appUrl);
  await expect(
    page.getByRole('link', { name: 'Source on GitHub' }),
  ).toHaveAttribute('href', 'https://github.com/osslabz/exhumail');
});

test('offers offline use only in the hosted build', async ({
  page,
  appUrl,
  origin,
}) => {
  await page.goto(appUrl);
  const offline = page.getByTestId('start-footer').getByText('Works offline');
  if (origin === 'http') await expect(offline).toBeVisible();
  else await expect(offline).toHaveCount(0);
});

test('shows a clear state while a folder is dragged over the card', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  const card = page.getByTestId('drop-zone');
  await expect(card).not.toHaveAttribute('data-dragging', 'true');
  await card.dispatchEvent('dragenter');
  await expect(card).toHaveAttribute('data-dragging', 'true');
  await card.dispatchEvent('dragleave');
  await expect(card).not.toHaveAttribute('data-dragging', 'true');
});

test('keeps the app when a file is dropped beside the drop card', async ({
  page,
  appUrl,
  browserName,
}) => {
  await page.goto(appUrl);
  await expect(page.getByTestId('open-folder')).toBeVisible();

  const { dropEffect, ...cancelled } = await dropFileOn(page, 'header');
  expect(cancelled).toEqual({ dragoverCancelled: true, dropCancelled: true });
  if (reportsDropEffect(browserName)) expect(dropEffect).toBe('none');
  await expect(page.getByTestId('start-notice')).toHaveCount(0);
});

test('the drop card still takes a drop', async ({
  page,
  appUrl,
  browserName,
}) => {
  await page.goto(appUrl);
  await expect(page.getByTestId('drop-zone')).toBeVisible();

  const { dropEffect, ...cancelled } = await dropFileOn(
    page,
    '[data-testid="drop-zone"]',
  );
  expect(cancelled).toEqual({ dragoverCancelled: true, dropCancelled: true });
  if (reportsDropEffect(browserName)) expect(dropEffect).not.toBe('none');
  await expect(page.getByTestId('start-notice')).toHaveText(
    'Drop one folder. Exhumail opens the folder that holds your mail.',
  );
});

test('announces each drop notice in a region that is always there', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  const region = page.getByRole('status', { name: 'Notice' });
  await expect(region).toBeAttached();
  await expect(region).toHaveText('');

  await dropFileOn(page, '[data-testid="drop-zone"]');
  await expect(region).toHaveText(
    'Drop one folder. Exhumail opens the folder that holds your mail.',
  );
  const first = await page.getByTestId('start-notice').elementHandle();

  await dropFileOn(page, '[data-testid="drop-zone"]');
  // The same text again reaches a screen reader only as a new node.
  await expect
    .poll(() => first?.evaluate((notice) => notice.isConnected))
    .toBe(false);
  await expect(region).toHaveText(
    'Drop one folder. Exhumail opens the folder that holds your mail.',
  );
});

test('does not scroll sideways on a phone', async ({ page, appUrl }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(appUrl);
  await expect(page.getByTestId('open-folder')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no axe violations in ${colorScheme} mode`, async ({
    page,
    appUrl,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', SKIP_REASON.axeOnce);
    await page.emulateMedia({ colorScheme });
    await page.goto(appUrl);
    await expect(page.getByTestId('open-folder')).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map(({ id }) => id)).toEqual([]);
  });
}
