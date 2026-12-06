import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIST = fileURLToPath(new URL('../../../dist', import.meta.url));
export const DIST_SINGLE = fileURLToPath(
  new URL('../../../dist-single', import.meta.url),
);

/** Globs of shipped files that a test aborts with page.route to stand in for a failed load. */
export const WORKER_SCRIPT = '**/appWorker-*.js';
export const SQLITE_WASM = '**/sqlite3*.wasm';

export function readDist(name: string): string {
  try {
    return readFileSync(join(DIST, name), 'utf8');
  } catch (error) {
    throw new Error(`dist/${name} is missing, run \`npm run build\``, {
      cause: error,
    });
  }
}

export function readSingleEntry(entry: string): string {
  try {
    return readFileSync(join(DIST_SINGLE, entry), 'utf8');
  } catch (error) {
    throw new Error(
      `dist-single/${entry} is missing, run \`npm run build:single\``,
      { cause: error },
    );
  }
}

const FIRST_HEAD_POLICY =
  /<head>\s*<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/;

/** The content of the CSP meta that opens the head, if it does. */
export const headPolicy = (html: string): string | undefined =>
  FIRST_HEAD_POLICY.exec(html)?.[1];
