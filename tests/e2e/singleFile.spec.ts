import { readFileSync } from 'node:fs';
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
