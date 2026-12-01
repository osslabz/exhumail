import { defineConfig, devices } from '@playwright/test';

const engines = {
  chromium: devices['Desktop Chrome'],
  firefox: devices['Desktop Firefox'],
  webkit: devices['Desktop Safari'],
};

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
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
    ...(process.env.EXHUMAIL_ARCHIVE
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
  // Order matters: the subpath server copies the dist/ the first server builds.
  webServer: [
    {
      command: 'npm run build && npm run build:single && npm run preview',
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
