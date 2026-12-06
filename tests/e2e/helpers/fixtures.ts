import { fileURLToPath, pathToFileURL } from 'node:url';
import { test as base } from '@playwright/test';

export type Origin = 'http' | 'file';

export const SINGLE_FILE_PATH = fileURLToPath(
  new URL('../../../dist-single/index.html', import.meta.url),
);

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
