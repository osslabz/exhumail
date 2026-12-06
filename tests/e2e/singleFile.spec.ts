import { readdirSync } from 'node:fs';
import {
  componentsMissingFrom,
  licenseHeadings,
  licensedComponentNames,
} from './helpers/bundledNotices';
import {
  DIST_SINGLE,
  headPolicy,
  readSingleEntry,
} from './helpers/buildOutput';
import { SKIP_REASON } from './helpers/engineSupport';
import { expect, test } from './helpers/fixtures';

test.skip(
  ({ support }) => support.project !== 'chromium',
  SKIP_REASON.buildOutputOnce,
);

for (const entry of ['index.html', 'probe.html']) {
  test(`single-file ${entry} contains no external script or wasm references`, () => {
    const html = readSingleEntry(entry);
    expect(html).not.toMatch(/<script[^>]*\ssrc=/);
    expect(html).not.toMatch(/\.wasm"/);
    // The message frame's own policy meta sits in the script, with a computed `content`.
    expect(
      html.match(/http-equiv="Content-Security-Policy" content="default-src/g),
    ).toHaveLength(1);
  });
}

const SINGLE_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src blob:; connect-src data:; img-src data: http: https:; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'";

for (const entry of ['index.html', 'probe.html']) {
  test(`sets the single-file policy first in the head of ${entry}`, () => {
    expect(headPolicy(readSingleEntry(entry))).toBe(SINGLE_POLICY);
  });
}

test('single-file build output holds only top-level html entries', () => {
  const entries = readdirSync(DIST_SINGLE, {
    recursive: true,
    encoding: 'utf8',
  });
  expect(entries.filter((entry) => !/^[^/\\]+\.html$/.test(entry))).toEqual([]);
});

test('single-file build has no pwa parts', () => {
  const html = readSingleEntry('index.html');
  expect(html).not.toContain('rel="manifest"');
  expect(html).not.toContain('serviceWorker.register');
  expect(html).not.toContain('sw.js');
  expect(
    readdirSync(DIST_SINGLE).filter((entry) =>
      /^(sw\.js|manifest\.webmanifest|icon)/.test(entry),
    ),
  ).toEqual([]);
});

test('single-file index carries the notices of every bundled component', () => {
  const html = readSingleEntry('index.html');
  const notices = /^<!doctype html>\s*<!--([\s\S]*?)-->/i.exec(html)?.[1] ?? '';
  expect(componentsMissingFrom(notices, 'single')).toEqual([]);
  expect(licenseHeadings(notices)).toEqual(
    licensedComponentNames('single').sort(),
  );
});
