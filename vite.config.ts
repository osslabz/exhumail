import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { cspPlugin } from './build/cspPlugin.ts';

type Entry = 'index';

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  const entry = (process.env.EXHUMAIL_ENTRY ?? 'index') as Entry;
  return {
    base: './',
    plugins: [
      svelte({ configFile: false }),
      cspPlugin(single ? 'single' : 'hosted'),
      ...(single ? [viteSingleFile()] : []),
    ],
    resolve: {
      alias: {
        '#create-app-worker': fileURLToPath(
          new URL(
            `./src/ui/createAppWorker.${single ? 'single' : 'hosted'}.ts`,
            import.meta.url,
          ),
        ),
      },
    },
    build: single
      ? {
          outDir: 'dist-single',
          emptyOutDir: entry === 'index',
          rollupOptions: { input: `${entry}.html` },
        }
      : {},
    server: { port: 8087 },
    preview: { port: 8088, strictPort: true },
    optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
    // Chromium fails to start a module worker from a blob: URL on file:// (opaque origin, no message), a classic one runs.
    worker: { format: single ? 'iife' : 'es' },
  };
});
