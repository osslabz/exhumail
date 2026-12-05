import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename, join } from 'node:path';
import { readNotice } from '../../build/bundledComponents.ts';
import {
  componentsMissingFrom,
  licenseHeadings,
  licensedComponentNames,
} from './bundledNotices';
import { expect, test } from './fixtures';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const LICENSES_FILE = 'third-party-licenses.md';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}
interface Manifest {
  description: string;
  icons: ManifestIcon[];
}

test.beforeEach(() => {
  test.skip(test.info().project.name !== 'chromium');
});

function readDist(name: string): string {
  try {
    return readFileSync(join(DIST, name), 'utf8');
  } catch (error) {
    throw new Error(`dist/${name} is missing, run \`npm run build\``, {
      cause: error,
    });
  }
}

function distFiles(): string[] {
  return readdirSync(DIST, { recursive: true, encoding: 'utf8' })
    .map((entry) => entry.replaceAll('\\', '/'))
    .filter((entry) => entry.includes('.'));
}

function pngSize(file: string): string {
  const bytes = readFileSync(join(DIST, file));
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

test('emits one self-contained service worker', () => {
  expect(readDist('sw.js')).not.toContain('importScripts');
  expect(distFiles().filter((file) => /^workbox-.*\.js$/.test(file))).toEqual(
    [],
  );
});

const SCANNED = /\.(?:html|js|css|webmanifest)$/;

/** The candidates `entry` names, directly or through the files it names. */
function reachableFrom(entry: string, candidates: string[]): Set<string> {
  const reached = new Set([entry]);
  const pending = [entry];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (!SCANNED.test(file)) continue;
    const text = readDist(file);
    for (const candidate of candidates) {
      if (!reached.has(candidate) && text.includes(basename(candidate))) {
        reached.add(candidate);
        pending.push(candidate);
      }
    }
  }
  return reached;
}

test('precaches exactly what index.html reaches', () => {
  const worker = readDist('sw.js');
  const files = distFiles();
  // sw.js names every precached file, so scanning it would reach them all.
  // The notices are for people reading the deployment, not for the app.
  // Vite sourcemaps, when enabled, add .map files, which the page never requests.
  const candidates = files.filter(
    (file) =>
      file !== 'sw.js' && file !== LICENSES_FILE && !file.endsWith('.map'),
  );
  const precached = candidates.filter((file) => worker.includes(`"${file}"`));
  expect(precached.sort()).toEqual(
    [...reachableFrom('index.html', candidates)].sort(),
  );
  expect(precached).not.toContain('probe.html');
  expect(worker).not.toContain(LICENSES_FILE);
  expect(files.some((file) => /^assets\/sqlite3-.*\.wasm$/.test(file))).toBe(
    true,
  );
});

test('links the manifest without an inline script', () => {
  const html = readDist('index.html');
  expect(html).toMatch(/<link[^>]*rel="manifest"/);
  const inlineScripts = (html.match(/<script\b[^>]*>/g) ?? []).filter(
    (tag) => !/\ssrc=/.test(tag),
  );
  expect(inlineScripts).toEqual([]);
});

const HOSTED_POLICY =
  "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' data: blob: http: https:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'";
const FIRST_HEAD_POLICY =
  /<head>\s*<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/;

for (const entry of ['index.html', 'probe.html']) {
  test(`sets the hosted policy first in the head of ${entry}`, () => {
    expect(FIRST_HEAD_POLICY.exec(readDist(entry))?.[1]).toBe(HOSTED_POLICY);
  });
}

test('describes the installable app', () => {
  const manifest = JSON.parse(readDist('manifest.webmanifest')) as Manifest;
  expect(manifest).toMatchObject({
    name: 'Exhumail',
    short_name: 'exhumail',
    start_url: './',
    scope: './',
    display: 'standalone',
  });
  expect(manifest.description).not.toBe('');
  for (const icon of manifest.icons) {
    expect(existsSync(join(DIST, icon.src)), icon.src).toBe(true);
    if (icon.type === 'image/png') {
      expect(pngSize(icon.src), icon.src).toBe(icon.sizes);
    }
  }
  const sizes = manifest.icons.map((icon) => icon.sizes);
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);
});

test('ships the notices of every bundled component', () => {
  expect(readDist('NOTICE')).toBe(readNotice());
  expect(componentsMissingFrom(readDist('NOTICE'), 'hosted')).toEqual([]);
  expect(licenseHeadings(readDist(LICENSES_FILE))).toEqual(
    licensedComponentNames('hosted').sort(),
  );
});
