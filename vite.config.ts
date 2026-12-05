import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { cspPlugin } from './build/cspPlugin.ts';
import { noticesPlugin } from './build/noticesPlugin.ts';
import pkg from './package.json' with { type: 'json' };

const LICENSES_FILE = 'third-party-licenses.md';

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

// The single-file build has no icon file to point at, and file:// icon requests violate its img-src.
const faviconLink: Plugin = {
  name: 'exhumail-favicon-link',
  transformIndexHtml: () => [
    {
      tag: 'link',
      attrs: { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
      injectTo: 'head',
    },
  ],
};

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  const flavor = single ? 'single' : 'hosted';
  const entry = readEntry(process.env.EXHUMAIL_ENTRY);
  return {
    base: './',
    publicDir: single ? false : 'public',
    plugins: [
      svelte({ configFile: false }),
      cspPlugin(flavor),
      noticesPlugin(flavor, LICENSES_FILE),
      VitePWA({
        disable: single,
        strategies: 'generateSW',
        registerType: 'prompt',
        injectRegister: false,
        workbox: {
          globPatterns: ['**/*.{html,js,css,wasm,svg,png,ico,webmanifest}'],
          // The probe is a diagnostic page that loads from the network.
          globIgnores: [
            '**/node_modules/**/*',
            'probe.html',
            'assets/probe-*.js',
            'assets/probeWorker-*.js',
            'assets/pingWorker-*.js',
          ],
          navigateFallback: 'index.html',
          // Without it the service worker answers the probe with the app.
          navigateFallbackDenylist: [/\/probe(?:\.html)?(?:\?|$)/],
          cleanupOutdatedCaches: true,
          inlineWorkboxRuntime: true,
        },
        manifest: {
          name: 'Exhumail',
          short_name: 'exhumail',
          description: pkg.description,
          id: './',
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#ffffff',
          theme_color: '#ffffff',
          icons: [
            { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
            { src: 'icon-64.png', sizes: '64x64', type: 'image/png' },
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: 'icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
      }),
      ...(single ? [viteSingleFile(), dropSqliteWorker1] : [faviconLink]),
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
          license: { fileName: LICENSES_FILE },
          rolldownOptions: { input: `${entry}.html` },
        }
      : {
          license: { fileName: LICENSES_FILE },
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
