import { defineConfig, devices } from '@playwright/test';

const engines = {
  chromium: devices['Desktop Chrome'],
  firefox: devices['Desktop Firefox'],
  webkit: devices['Desktop Safari'],
};

export default defineConfig({
  testDir: 'tests/e2e',
  reporter: 'list',
  use: { baseURL: 'http://localhost:8088' },
  projects: [
    ...Object.entries(engines).map(([name, device]) => ({
      name,
      use: { ...device, origin: 'http' as const },
    })),
    ...Object.entries(engines).map(([name, device]) => ({
      name: `${name}-file`,
      use: { ...device, origin: 'file' as const },
    })),
  ],
  webServer: {
    command: 'npm run build && npm run build:single && npm run preview',
    url: 'http://localhost:8088',
    reuseExistingServer: !process.env.CI,
  },
});
