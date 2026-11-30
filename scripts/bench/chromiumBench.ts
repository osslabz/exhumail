import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import type { BenchResult } from './benchQueries.ts';
import type { ChromiumAttribution } from './chromiumAttribution.ts';
import { describeMachine } from './host.ts';

const NO_TIMEOUT = 0;

/** A persistent context has no Browser object to ask, so read the version from the user agent. */
async function chromiumVersion(page: Page): Promise<string> {
  const userAgent = await page.evaluate(() => navigator.userAgent);
  return /Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? 'unknown';
}

/**
 * Runs `measure` in a page of a fresh on-disk profile, so OPFS starts empty and, unlike in an
 * incognito context, its file calls reach a real file. The first console or page error fails the run.
 */
async function inBenchPage<T>(
  baseUrl: string,
  archiveDir: string,
  measure: () => Promise<T>,
): Promise<{ result: T; browserVersion: string }> {
  const profileDir = await mkdtemp(join(tmpdir(), 'exhumail-bench-profile-'));
  let context: BrowserContext | undefined;
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      headless: true,
    });
    const page = context.pages()[0] ?? (await context.newPage());
    const firstFailure = new Promise<never>((_, reject) => {
      page.on('console', (message) => {
        if (message.type() === 'error') {
          reject(new Error(`The bench page logged: ${message.text()}`));
        }
      });
      page.on('pageerror', (error) =>
        reject(new Error(`The bench page failed: ${error.message}`)),
      );
    });
    page.setDefaultTimeout(NO_TIMEOUT);
    const measured = (async () => {
      await page.goto(new URL('scripts/bench/bench.html', baseUrl).href);
      await page.waitForFunction(() => 'exhumailBench' in window);
      await page.setInputFiles('#bench-input', archiveDir);
      return page.evaluate(measure);
    })();
    // Whichever loses the race must not become an unhandled rejection.
    measured.catch(() => undefined);
    firstFailure.catch(() => undefined);
    const result = await Promise.race([measured, firstFailure]);
    return { result, browserVersion: await chromiumVersion(page) };
  } finally {
    await context?.close().catch(() => undefined);
    await rm(profileDir, { recursive: true, force: true }).catch((error) =>
      console.warn(`Could not remove ${profileDir}: ${String(error)}`),
    );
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
  const { result, browserVersion } = await inBenchPage(
    baseUrl,
    archiveDir,
    () => window.exhumailBench.run(),
  );
  if (onAttribution !== undefined) {
    const { result: attribution } = await inBenchPage(baseUrl, archiveDir, () =>
      window.exhumailBench.runAttribution(),
    );
    onAttribution(attribution);
  }
  return {
    ...result,
    machine: `${describeMachine()}, Chromium ${browserVersion} headless`,
  };
}
