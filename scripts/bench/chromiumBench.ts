import { chromium, type Browser } from '@playwright/test';
import type { BenchResult } from './benchQueries.ts';
import type { PageBenchResult } from './benchPage.ts';
import type { ChromiumAttribution } from './chromiumAttribution.ts';
import { describeMachine } from './host.ts';

const NO_TIMEOUT = 0;

/** Runs `measure` in a page of a fresh context, so OPFS starts empty. Any console or page error fails the run. */
async function inBenchPage<T>(
  browser: Browser,
  baseUrl: string,
  archiveDir: string,
  measure: () => Promise<T>,
): Promise<T> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const failures: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') failures.push(message.text());
    });
    page.on('pageerror', (error) => failures.push(error.message));
    page.setDefaultTimeout(NO_TIMEOUT);
    await page.goto(new URL('scripts/bench/bench.html', baseUrl).href);
    await page.waitForFunction(() => 'exhumailBench' in window);
    await page.setInputFiles('#bench-input', archiveDir);
    const result = await page.evaluate(measure);
    if (failures.length > 0) {
      throw new Error(`The bench page reported:\n${failures.join('\n')}`);
    }
    return result;
  } finally {
    await context.close();
  }
}

/**
 * Indexes the archive with the real worker on OPFS in headless Chromium and times the queries.
 * `onAttribution` receives the stage split and re-index timings of a second run in a bench worker.
 */
export async function runChromiumBench(
  baseUrl: string,
  archiveDir: string,
  onAttribution?: (attribution: ChromiumAttribution) => void,
): Promise<BenchResult> {
  const browser = await chromium.launch({ headless: true });
  try {
    const result: PageBenchResult = await inBenchPage(
      browser,
      baseUrl,
      archiveDir,
      () => window.exhumailBench.run(),
    );
    if (onAttribution !== undefined) {
      onAttribution(
        await inBenchPage(browser, baseUrl, archiveDir, () =>
          window.exhumailBench.runAttribution(),
        ),
      );
    }
    return {
      ...result,
      machine: `${describeMachine()}, Chromium ${browser.version()} headless`,
    };
  } finally {
    await browser.close();
  }
}
