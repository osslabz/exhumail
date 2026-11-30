import { readdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, SINGLE_FILE_PATH, test } from './fixtures';

test('single-file build contains no external script or wasm references', () => {
  test.skip(test.info().project.name !== 'chromium');
  let html: string;
  try {
    html = readFileSync(SINGLE_FILE_PATH, 'utf8');
  } catch (error) {
    throw new Error(
      'dist-single/index.html is missing, run `npm run build:single`',
      { cause: error },
    );
  }
  expect(html).not.toMatch(/<script[^>]*\ssrc=/);
  expect(html).not.toMatch(/\.wasm"/);
  expect(html.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
});

test('single-file build output holds only top-level html entries', () => {
  test.skip(test.info().project.name !== 'chromium');
  const entries = readdirSync(dirname(SINGLE_FILE_PATH), {
    recursive: true,
    encoding: 'utf8',
  });
  expect(entries.filter((entry) => !/^[^/\\]+\.html$/.test(entry))).toEqual([]);
});
