import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { DIST, DIST_SINGLE } from './tests/e2e/helpers/buildOutput';

const engines = {
  chromium: devices['Desktop Chrome'],
  firefox: devices['Desktop Firefox'],
  webkit: devices['Desktop Safari'],
};

const testsBuildOnDisk = process.env.EXHUMAIL_PREBUILT === '1';
const realArchive = process.env.EXHUMAIL_ARCHIVE;

if (testsBuildOnDisk) {
  for (const dir of [DIST, DIST_SINGLE]) {
    if (!existsSync(join(dir, 'index.html'))) {
      throw new Error(
        `${basename(dir)}/index.html is missing; EXHUMAIL_PREBUILT tests the build on disk`,
      );
    }
  }
}

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  // The HTML report copies error-context.md, whose page snapshot holds a real archive's mail.
  reporter:
    process.env.CI && !realArchive
      ? [['list'], ['html', { open: 'never' }]]
      : 'list',
  use: { baseURL: 'http://localhost:8088', trace: 'retain-on-failure' },
  projects: [
    ...Object.entries(engines).map(([name, device]) => ({
      name,
      use: { ...device, origin: 'http' as const },
    })),
    ...Object.entries(engines).map(([name, device]) => ({
      name: `${name}-file`,
      use: { ...device, origin: 'file' as const },
    })),
    // Local only: runs against a real archive and never in CI.
    ...(realArchive
      ? [
          {
            name: 'acceptance',
            testDir: 'tests/acceptance',
            timeout: 6 * 60 * 60 * 1000,
            retries: 0,
            use: {
              ...engines.chromium,
              trace: 'off' as const,
              screenshot: 'off' as const,
              video: 'off' as const,
            },
          },
        ]
      : []),
  ],
  // Order matters: unless EXHUMAIL_PREBUILT is 1, the first server builds the dist/ the subpath server serves.
  webServer: [
    {
      command: testsBuildOnDisk
        ? 'npm run preview'
        : 'npm run build && npm run build:single && npm run preview',
      url: 'http://localhost:8088',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node scripts/serve-subpath.ts',
      url: 'http://localhost:8086/exhumail/',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
