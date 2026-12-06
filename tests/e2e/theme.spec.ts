import type { Page } from '@playwright/test';
import { collectCspViolations } from './helpers/cspViolations';
import {
  FIXTURE_DIRS,
  openViaInput,
  waitForIndex,
} from './helpers/archiveFixtures';
import {
  expect,
  skipFileOriginOutsideChromium,
  test,
} from './helpers/fixtures';

skipFileOriginOutsideChromium();

const LIGHT = { background: 'rgb(255, 255, 255)', color: 'rgb(31, 35, 40)' };
const DARK = { background: 'rgb(30, 31, 34)', color: 'rgb(230, 237, 243)' };

async function openStartScreen(page: Page, appUrl: string) {
  await page.goto(appUrl);
  await expect(page.getByTestId('storage-mode')).not.toBeEmpty();
}

const bodyColors = (page: Page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return { background: style.backgroundColor, color: style.color };
  });

test('uses the light palette by default', async ({ page, appUrl }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openStartScreen(page, appUrl);
  expect(await bodyColors(page)).toEqual(LIGHT);
});

test('follows a dark system preference', async ({ page, appUrl }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openStartScreen(page, appUrl);
  expect(await bodyColors(page)).toEqual(DARK);
});

test('switches when the preference changes', async ({ page, appUrl }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openStartScreen(page, appUrl);
  expect(await bodyColors(page)).toEqual(LIGHT);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await bodyColors(page)).toEqual(DARK);
});

test('shows a focus ring for keyboard focus only', async ({ page, appUrl }) => {
  await openStartScreen(page, appUrl);
  const focusedOutline = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      if (!active || active === document.body) return null;
      const style = getComputedStyle(active);
      return {
        tag: active.tagName,
        style: style.outlineStyle,
        width: style.outlineWidth,
        color: style.outlineColor,
      };
    });

  // WebKit does not focus a button on click; either way no ring shows.
  await page.getByRole('button').first().click();
  expect((await focusedOutline())?.style ?? 'none').toBe('none');

  for (let presses = 0; presses < 10; presses++) {
    await page.keyboard.press('Tab');
    if ((await focusedOutline())?.tag === 'BUTTON') break;
  }
  expect(await focusedOutline()).toEqual({
    tag: 'BUTTON',
    style: 'solid',
    width: '2px',
    color: 'rgb(9, 105, 218)',
  });
});

test('rings the active row while the list has focus', async ({
  page,
  appUrl,
}) => {
  await page.goto(appUrl);
  await openViaInput(page, FIXTURE_DIRS.readerCases);
  await waitForIndex(page);
  const rows = page.getByTestId('message-row');
  await rows.first().click();
  await page.keyboard.press('j');
  const selected = page.locator(
    '[data-testid="message-row"][aria-selected="true"]',
  );
  const outline = () =>
    selected.evaluate((row) => {
      const style = getComputedStyle(row);
      return {
        style: style.outlineStyle,
        width: style.outlineWidth,
        color: style.outlineColor,
      };
    });
  await expect
    .poll(outline)
    .toEqual({ style: 'solid', width: '2px', color: 'rgb(9, 105, 218)' });
  await page.getByTestId('search-input').focus();
  await expect
    .poll(outline)
    .toEqual({ style: 'solid', width: '2px', color: 'rgb(89, 99, 110)' });
});

test('loads the theme without CSP violations', async ({ page, appUrl }) => {
  const readViolations = await collectCspViolations(page);
  await openStartScreen(page, appUrl);
  expect(await bodyColors(page)).toEqual(LIGHT);
  expect(await readViolations()).toEqual([]);
});

function luminance(rgb: string): number {
  const [r = 0, g = 0, b = 0] = (rgb.match(/\d+/g) ?? [])
    .slice(0, 3)
    .map((value) => {
      const c = Number(value) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`keeps text and accent at WCAG AA contrast in ${colorScheme}`, async ({
    page,
    appUrl,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openStartScreen(page, appUrl);
    const colors = await page.evaluate(() => {
      const probe = document.createElement('span');
      document.body.append(probe);
      const resolve = (
        token: string,
        property: 'color' | 'backgroundColor',
      ) => {
        probe.style[property] = `var(${token})`;
        return getComputedStyle(probe)[property];
      };
      const resolved = {
        fg: resolve('--fg', 'color'),
        muted: resolve('--muted', 'color'),
        accent: resolve('--accent', 'color'),
        bg: resolve('--bg', 'backgroundColor'),
        pane: resolve('--pane', 'backgroundColor'),
        selected: resolve('--selected', 'backgroundColor'),
        selectedInactive: resolve('--selected-inactive', 'backgroundColor'),
        mark: resolve('--mark', 'backgroundColor'),
      };
      probe.remove();
      return resolved;
    });
    const pairs: [string, string][] = [
      [colors.fg, colors.bg],
      [colors.fg, colors.pane],
      [colors.fg, colors.selected],
      [colors.fg, colors.selectedInactive],
      [colors.fg, colors.mark],
      [colors.muted, colors.bg],
      [colors.muted, colors.pane],
      [colors.accent, colors.bg],
      [colors.accent, colors.pane],
    ];
    for (const [foreground, background] of pairs) {
      expect(
        contrast(foreground, background),
        `${foreground} on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
}
