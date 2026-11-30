import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { cspPlugin } from './build/cspPlugin.ts';

const ENTRIES = ['index', 'probe'] as const;
type Entry = (typeof ENTRIES)[number];

function readEntry(value: string | undefined): Entry {
  const entry = value ?? 'index';
  const known = ENTRIES.find((candidate) => candidate === entry);
  if (!known) {
    throw new Error(
      `EXHUMAIL_ENTRY must be one of ${ENTRIES.join(', ')}, got "${entry}"`,
    );
  }
  return known;
}

// The package's unused Worker1 promiser default references this worker through new URL, so Vite emits it.
const dropSqliteWorker1: Plugin = {
  name: 'exhumail-drop-sqlite-worker1',
  generateBundle(_options, bundle) {
    for (const fileName of Object.keys(bundle)) {
      if (/sqlite3-worker1/.test(fileName)) delete bundle[fileName];
    }
  },
};

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  const flavor = single ? 'single' : 'hosted';
  const entry = readEntry(process.env.EXHUMAIL_ENTRY);
  return {
    base: './',
    plugins: [
      svelte({ configFile: false }),
      cspPlugin(flavor),
      ...(single ? [viteSingleFile(), dropSqliteWorker1] : []),
    ],
    resolve: {
      alias: {
        '#create-app-worker': fileURLToPath(
          new URL(`./src/ui/createAppWorker.${flavor}.ts`, import.meta.url),
        ),
        '#create-probe-worker': fileURLToPath(
          new URL(
            `./src/probe/createProbeWorker.${flavor}.ts`,
            import.meta.url,
          ),
        ),
      },
    },
    build: single
      ? {
          outDir: 'dist-single',
          emptyOutDir: entry === 'index',
          rolldownOptions: { input: `${entry}.html` },
        }
      : {
          rolldownOptions: {
            input: {
              index: fileURLToPath(new URL('./index.html', import.meta.url)),
              probe: fileURLToPath(new URL('./probe.html', import.meta.url)),
            },
          },
        },
    server: { port: 8087 },
    preview: { port: 8088, strictPort: true },
    optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
    // Chromium fails to start a module worker from a blob: URL on file:// (opaque origin, no message), a classic one runs.
    worker: { format: single ? 'iife' : 'es' },
  };
});
