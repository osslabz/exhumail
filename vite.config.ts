import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [svelte({ configFile: false })],
  resolve: {
    alias: {
      '#create-app-worker': fileURLToPath(
        new URL(
          `./src/ui/createAppWorker.${mode === 'single' ? 'single' : 'hosted'}.ts`,
          import.meta.url,
        ),
      ),
    },
  },
  server: { port: 8087 },
  preview: { port: 8088, strictPort: true },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
}));
