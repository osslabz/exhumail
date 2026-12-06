import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test as base } from '@playwright/test';
import { DIST_SINGLE } from './buildOutput';
import { engineSupport, type EngineSupport } from './engineSupport';

export type Origin = 'http' | 'file';

export const SINGLE_FILE_PATH = join(DIST_SINGLE, 'index.html');

/** The hosted build as the sub-path server serves it. */
export const SUBPATH_URL = 'http://localhost:8086/exhumail/';

export const test = base.extend<
  { appUrl: string; tempDir: string },
  { origin: Origin; support: EngineSupport }
>({
  origin: ['http', { option: true, scope: 'worker' }],
  support: [
    async ({ browserName, origin }, use) =>
      use(engineSupport(browserName, origin)),
    { scope: 'worker' },
  ],
  appUrl: async ({ origin, baseURL }, use) => {
    await use(
      origin === 'file' ? pathToFileURL(SINGLE_FILE_PATH).href : `${baseURL}/`,
    );
  },
  // eslint-disable-next-line no-empty-pattern -- Playwright reads the dependencies from a destructured first argument
  tempDir: async ({}, use) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'exhumail-e2e-'));
    await use(tempDir);
    rmSync(tempDir, { recursive: true, force: true });
  },
});

export { expect } from '@playwright/test';

/** Only Chromium can open the single-file build from file://. */
export function skipFileOriginOutsideChromium(): void {
  test.beforeEach(({ browserName, origin }) => {
    test.skip(origin === 'file' && browserName !== 'chromium');
  });
}
