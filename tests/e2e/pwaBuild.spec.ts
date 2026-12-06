import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readNotice } from '../../build/bundledComponents.ts';
import {
  componentsMissingFrom,
  licenseHeadings,
  licensedComponentNames,
} from './helpers/bundledNotices';
import { DIST, headPolicy, readDist } from './helpers/buildOutput';
import { SKIP_REASON } from './helpers/engineSupport';
import { expect, test } from './helpers/fixtures';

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

test.skip(
  ({ support }) => support.project !== 'chromium',
  SKIP_REASON.buildOutputOnce,
);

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
  // Left out: sw.js names every precached file, the notices are for people, and the page never requests .map files.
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
  "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' data: http: https:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'";

for (const entry of ['index.html', 'probe.html']) {
  test(`sets the hosted policy first in the head of ${entry}`, () => {
    expect(headPolicy(readDist(entry))).toBe(HOSTED_POLICY);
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
