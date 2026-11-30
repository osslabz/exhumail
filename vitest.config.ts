import { defineConfig } from 'vitest/config';

// Instrumentation slows the linear-time and synthetic archive tests past the default 5 s.
const coverageTestTimeout = 30_000;
const coverageRun = process.argv.includes('--coverage');

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    restoreMocks: true,
    unstubGlobals: true,
    ...(coverageRun && { testTimeout: coverageTestTimeout }),
    coverage: { include: ['src/**/*.ts'] },
  },
});
