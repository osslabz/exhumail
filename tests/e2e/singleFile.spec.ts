import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, SINGLE_FILE_PATH, test } from './fixtures';

for (const entry of ['index.html', 'probe.html']) {
  test(`single-file ${entry} contains no external script or wasm references`, () => {
    test.skip(test.info().project.name !== 'chromium');
    let html: string;
    try {
      html = readFileSync(join(dirname(SINGLE_FILE_PATH), entry), 'utf8');
    } catch (error) {
      throw new Error(
        `dist-single/${entry} is missing, run \`npm run build:single\``,
        { cause: error },
      );
    }
    expect(html).not.toMatch(/<script[^>]*\ssrc=/);
    expect(html).not.toMatch(/\.wasm"/);
    // The message frame's own policy meta sits in the script, with a computed `content`.
    expect(
      html.match(/http-equiv="Content-Security-Policy" content="default-src/g),
    ).toHaveLength(1);
  });
}

test('single-file build output holds only top-level html entries', () => {
  test.skip(test.info().project.name !== 'chromium');
  const entries = readdirSync(dirname(SINGLE_FILE_PATH), {
    recursive: true,
    encoding: 'utf8',
  });
  expect(entries.filter((entry) => !/^[^/\\]+\.html$/.test(entry))).toEqual([]);
});

test('single-file build has no pwa parts', () => {
  test.skip(test.info().project.name !== 'chromium');
  const directory = dirname(SINGLE_FILE_PATH);
  const html = readFileSync(join(directory, 'index.html'), 'utf8');
  expect(html).not.toContain('rel="manifest"');
  expect(html).not.toContain('serviceWorker.register');
  expect(html).not.toContain('sw.js');
  expect(
    readdirSync(directory).filter((entry) =>
      /^(sw\.js|manifest\.webmanifest|icon)/.test(entry),
    ),
  ).toEqual([]);
});
