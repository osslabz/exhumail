import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_SETS } from '../../../../scripts/fixtures/archiveTrees';

const FIXTURES_DIR = join(import.meta.dirname, '../../../../fixtures');

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}

describe('committed fixtures', () => {
  it.each(Object.entries(FIXTURE_SETS))(
    'fixtures/%s holds exactly the generated files with identical bytes',
    (key, tree) => {
      const dir = join(FIXTURES_DIR, key);
      expect(listFiles(dir)).toEqual([...tree.keys()].sort());
      for (const [path, bytes] of tree) {
        expect(new Uint8Array(readFileSync(join(dir, path))), path).toEqual(
          bytes,
        );
      }
    },
  );
});
