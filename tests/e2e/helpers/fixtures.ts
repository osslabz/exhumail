import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test as base } from '@playwright/test';
import { DIST_SINGLE } from './buildOutput';

export type Origin = 'http' | 'file';

export const SINGLE_FILE_PATH = join(DIST_SINGLE, 'index.html');

/** The hosted build as the sub-path server serves it. */
export const SUBPATH_URL = 'http://localhost:8086/exhumail/';

export const test = base.extend<{ appUrl: string }, { origin: Origin }>({
  origin: ['http', { option: true, scope: 'worker' }],
  appUrl: async ({ origin, baseURL }, use) => {
    await use(
      origin === 'file' ? pathToFileURL(SINGLE_FILE_PATH).href : `${baseURL}/`,
    );
  },
});

export { expect } from '@playwright/test';

/** Only Chromium can open the single-file build from file://. */
export function skipFileOriginOutsideChromium(): void {
  test.beforeEach(({ browserName, origin }) => {
    test.skip(origin === 'file' && browserName !== 'chromium');
  });
}
