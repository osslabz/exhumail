import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const SOURCE = 'public/icon.svg';
// A maskable icon survives a circular crop of 80 % of its width; 70 % keeps the mound's corners inside it.
const MASKABLE_MARK_SHARE = 0.7;

const svg = readFileSync(SOURCE, 'utf8');
const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

async function render(
  page: import('@playwright/test').Page,
  size: number,
  markShare: number,
  background: string,
): Promise<Buffer> {
  const markSize = Math.round(size * markShare);
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<body style="margin:0;background:${background};display:grid;place-items:center;height:100vh">
      <img src="${svgDataUrl}" width="${markSize}" height="${markSize}" style="display:block">
    </body>`,
  );
  return page.screenshot({ omitBackground: background === 'transparent' });
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const size of [64, 192, 512]) {
    writeFileSync(
      `public/icon-${size}.png`,
      await render(page, size, 1, 'transparent'),
    );
  }
  writeFileSync(
    'public/icon-maskable-512.png',
    await render(page, 512, MASKABLE_MARK_SHARE, '#ffffff'),
  );
} finally {
  await browser.close();
}
