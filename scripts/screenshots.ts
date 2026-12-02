import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';

const FIXTURE = fileURLToPath(
  new URL('../fixtures/reader-cases', import.meta.url),
);
const OUTPUT = fileURLToPath(new URL('../docs/images/', import.meta.url));

mkdirSync(OUTPUT, { recursive: true });

const server = await preview({
  preview: { port: 0, strictPort: false, open: false },
});
const url = server.resolvedUrls?.local[0];
if (url === undefined) {
  throw new Error('the preview server has no URL; run `npm run build` first');
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'light',
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2020-03-13T12:00:00Z'));
  await page.goto(url);

  await page.getByTestId('folder-input').setInputFiles(FIXTURE);
  await page
    .getByTestId('index-status')
    .filter({ hasText: 'Index complete.' })
    .waitFor({ timeout: 60_000 });

  await page
    .getByTestId('message-row')
    .filter({
      has: page
        .getByTestId('row-subject')
        .getByText('HTML showcase', { exact: true }),
    })
    .click();
  await page
    .getByTestId('header-subject')
    .filter({ hasText: 'HTML showcase' })
    .waitFor();
  await page.screenshot({ path: `${OUTPUT}archive-view.png` });

  await page.getByTestId('search-input').fill('has:attachment');
  await page.getByTestId('advanced-search-toggle').click();
  await page.getByTestId('advanced-search').waitFor();
  await expect(page.getByTestId('message-count')).not.toHaveText(
    '1204 messages',
  );
  await page.screenshot({ path: `${OUTPUT}search.png` });

  await page.getByTestId('close-archive').click();
  await page.goto(url);
  await page.getByTestId('remembered-archive').first().waitFor();
  await page.screenshot({ path: `${OUTPUT}start-screen.png` });
} finally {
  await browser.close();
  await server.close();
}
