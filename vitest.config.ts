import { defineConfig } from 'vitest/config';

// Instrumentation slows the linear-time and synthetic archive tests past the default 5 s.
const coverageTestTimeout = 30_000;
const coverageRun = process.argv.includes('--coverage');

export default defineConfig({
  test: {
    environment: 'node',
    restoreMocks: true,
    unstubGlobals: true,
    ...(coverageRun && { testTimeout: coverageTestTimeout }),
    coverage: {
      include: ['src/**/*.ts'],
      // Thresholds sit at the measured level so coverage cannot drop unnoticed.
      thresholds: { statements: 91, branches: 93, functions: 89, lines: 91 },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          exclude: ['tests/unit/**/*.timing.test.ts'],
        },
      },
      {
        // Wall-clock ratio checks run alone so other test files cannot steal their CPU.
        extends: true,
        test: {
          name: 'timing',
          include: ['tests/unit/**/*.timing.test.ts'],
          sequence: { groupOrder: 1 },
          fileParallelism: false,
          maxWorkers: 1,
          // Each ratio takes 18 samples of a large input, which a shared runner can stretch past the default.
          testTimeout: 30_000,
        },
      },
    ],
  },
});
